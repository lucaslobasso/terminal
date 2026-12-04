using System.Text.Json.Nodes;

namespace Terminal.Server;

/// <summary>Outcome of POST /api/request: 200 with a body, or an error status and message.</summary>
public sealed record RequestOutcome(int Status, RequestResponse? Added, string Message)
{
    public static RequestOutcome Fail(int status, string message) => new(status, null, message);
}

/// <summary>
/// Adds movies (Radarr) and series (Sonarr) with saved defaults, and feeds the Search screen: Arr lookups and a
/// TMDB trending list. Replaces a separate Seerr. Admin-only; the endpoints check that. Download progress, the detail
/// page and cancelling live in RequestService.Detail.cs.
/// </summary>
public sealed partial class RequestService
{
    public const string TmdbBase = "https://api.themoviedb.org/3";
    private static readonly TimeSpan TrendingTtl = TimeSpan.FromHours(6);
    private static readonly TimeSpan LibraryTtl = TimeSpan.FromSeconds(30);
    private const int MaxPerService = 20;

    private readonly UpstreamHttp _http;
    private readonly string? _tmdbKey;
    private readonly ArrApi? _radarr;
    private readonly ArrApi? _sonarr;
    private readonly Lock _lock = new();
    private readonly Dictionary<string, (DateTimeOffset At, List<TmdbItem> Items)> _trending = [];
    private readonly Dictionary<string, (DateTimeOffset At, List<ArrMedia> Items)> _library = [];
    private readonly YtResolver? _yt;

    public RequestService(UpstreamHttp http, TerminalOptions opts, YtResolver yt)
    {
        _http = http;
        _tmdbKey = opts.TmdbApiKey;
        _jf = new JellyfinApi(http, opts);
        if (opts.CanYouTube) _yt = yt;
        if (opts.Radarr is { } r) _radarr = new ArrApi(http.Api, r, "Radarr");
        if (opts.Sonarr is { } s) _sonarr = new ArrApi(http.Api, s, "Sonarr");
    }

    public bool HasRadarr => _radarr is not null;
    public bool HasSonarr => _sonarr is not null;
    public bool HasTmdb => _tmdbKey is not null;

    private ArrApi? For(string kind) => kind == "movie" ? _radarr : _sonarr;

    // ---- Search ----

    /// <summary>Movies (Radarr lookup) then series (Sonarr lookup). One failing app is skipped; all failing throws.</summary>
    public async Task<List<DiscoverItem>> SearchAsync(string term, CancellationToken ct)
    {
        var q = Uri.EscapeDataString(term);
        var movies = _radarr?.GetAsync($"/api/v3/movie/lookup?term={q}", UpstreamJson.Default.ListArrMedia, ct);
        var series = _sonarr?.GetAsync($"/api/v3/series/lookup?term={q}", UpstreamJson.Default.ListArrMedia, ct);
        var found = new List<(string Kind, ArrMedia Media, DiscoverItem Item)>();
        UpstreamException? failure = null;
        var ok = 0;
        foreach (var (task, kind) in new[] { (movies, "movie"), (series, "series") })
        {
            if (task is null) continue;
            try
            {
                found.AddRange((await task).Take(MaxPerService)
                    .Select(m => (kind, m, kind == "movie" ? DiscoverMap.FromRadarr(m) : DiscoverMap.FromSonarr(m))));
                ok++;
            }
            catch (UpstreamException e)
            {
                failure ??= e;
            }
        }
        if (ok == 0 && failure is not null) throw failure;
        return await WithProgressAsync(found, ct);
    }

    // ---- Trending (TMDB) ----

    /// <summary>Kind movie or series (this week's TMDB trending), or anime (popular Japanese animated series, as series items).</summary>
    /// <summary>Called after a user's dismissals change. The recommendation unit clears its per-user seed cache here.</summary>
    public void InvalidateUser(string userId)
    {
        // Trending is global and filtered per request; the recommendation seeds are per user.
        InvalidateRecommendations(userId);
    }

    public async Task<List<DiscoverItem>> TrendingAsync(string kind, CancellationToken ct)
    {
        var trending = await TmdbTrendingAsync(kind, ct);
        var arrKind = kind == "movie" ? "movie" : "series";
        var library = await LibraryAsync(arrKind, ct);
        var found = new List<(string Kind, ArrMedia Media, DiscoverItem Item)>();
        foreach (var t in trending.Take(MaxPerService))
        {
            var item = DiscoverMap.FromTmdb(t, arrKind, library);
            if (kind == "anime") item = item with { Anime = true };
            var match = t.Id > 0 ? library.FirstOrDefault(m => m.TmdbId == t.Id) : null;
            found.Add((arrKind, match ?? new ArrMedia(), item));
        }
        var withProgress = await WithProgressAsync(found, ct);
        return await WithProvidersAsync(withProgress, ct);
    }

    private async Task<List<TmdbItem>> TmdbTrendingAsync(string kind, CancellationToken ct)
    {
        lock (_lock)
            if (_trending.TryGetValue(kind, out var hit) && DateTimeOffset.UtcNow - hit.At < TrendingTtl) return hit.Items;
        var path = kind switch
        {
            "movie" => "/trending/movie/week?page=1",
            "anime" => "/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc&page=1",
            _ => "/trending/tv/week?page=1",
        };
        var page = await TmdbGetAsync(path, UpstreamJson.Default.TmdbPage, ct);
        lock (_lock) _trending[kind] = (DateTimeOffset.UtcNow, page.Results);
        return page.Results;
    }

    private async Task<T> TmdbGetAsync<T>(string pathAndQuery, System.Text.Json.Serialization.Metadata.JsonTypeInfo<T> type, CancellationToken ct)
    {
        const string service = "TMDB";
        var key = _tmdbKey ?? throw new UpstreamException("TMDB_API_KEY is not configured");
        var url = TmdbBase + pathAndQuery;
        var v3 = DiscoverMap.IsTmdbV3Key(key);
        if (v3) url += (url.Contains('?') ? "&" : "?") + "api_key=" + Uri.EscapeDataString(key);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!v3) req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + key);
        req.Headers.TryAddWithoutValidation("Accept", "application/json");
        using var res = await Http.SendAsync(_http.Api, req, service, ct);
        Http.EnsureOk(res, service);
        return await Http.ReadAsync(res, type, service, ct);
    }

    /// <summary>The whole Radarr movie or Sonarr series list, cached for two minutes (dropped after an add).</summary>
    private async Task<List<ArrMedia>> LibraryAsync(string kind, CancellationToken ct)
    {
        lock (_lock)
            if (_library.TryGetValue(kind, out var hit) && DateTimeOffset.UtcNow - hit.At < LibraryTtl) return hit.Items;
        var arr = For(kind) ?? throw new UpstreamException($"{(kind == "movie" ? "Radarr" : "Sonarr")} is not configured");
        var list = await arr.GetAsync(kind == "movie" ? "/api/v3/movie" : "/api/v3/series", UpstreamJson.Default.ListArrMedia, ct);
        lock (_lock) _library[kind] = (DateTimeOffset.UtcNow, list);
        return list;
    }

    private void InvalidateLibrary(string kind)
    {
        lock (_lock)
        {
            _library.Remove(kind);
            _queues.Remove(kind);
        }
    }

    // ---- Options and defaults ----

    private static async Task<(List<ArrQualityProfile> Profiles, List<ArrRootFolder> Roots)> ChoicesAsync(ArrApi arr, CancellationToken ct)
    {
        var profiles = arr.GetAsync("/api/v3/qualityprofile", UpstreamJson.Default.ListArrQualityProfile, ct);
        var roots = arr.GetAsync("/api/v3/rootfolder", UpstreamJson.Default.ListArrRootFolder, ct);
        return (await profiles, await roots);
    }

    public async Task<RequestOptionsResponse> OptionsAsync(TerminalSettings s, CancellationToken ct)
    {
        var movieTask = _radarr is null ? null : ChoicesAsync(_radarr, ct);
        var seriesTask = _sonarr is null ? null : ChoicesAsync(_sonarr, ct);
        var movie = movieTask is null ? ((List<ArrQualityProfile>, List<ArrRootFolder>)?)null : await movieTask;
        var series = seriesTask is null ? ((List<ArrQualityProfile>, List<ArrRootFolder>)?)null : await seriesTask;

        static ArrOptions Options((List<ArrQualityProfile> P, List<ArrRootFolder> R) c) => new(
            c.P.Where(p => p.Id > 0).Select(p => new ProfileOption(p.Id, p.Name ?? $"Profile {p.Id}")).ToList(),
            c.R.Where(r => !string.IsNullOrWhiteSpace(r.Path)).Select(r => new RootOption(r.Path!)).ToList());

        var defaults = new RequestDefaults(
            movie is { } m ? DiscoverMap.ResolveProfile(s.MovieProfileId, m.Item1) : null,
            movie is { } m2 ? DiscoverMap.ResolveRoot(s.MovieRootFolder, m2.Item2) : null,
            series is { } sr ? DiscoverMap.ResolveProfile(s.SeriesProfileId, sr.Item1) : null,
            series is { } sr2 ? DiscoverMap.ResolveRoot(s.SeriesRootFolder, sr2.Item2) : null);
        return new RequestOptionsResponse(movie is { } a ? Options(a) : null, series is { } b ? Options(b) : null, defaults);
    }

    private const string PickDefaults = "Pick add defaults in Terminal Settings";

    // ---- Add ----

    /// <summary>Adds a movie (by TMDB id) or a series (by TVDB id, or TMDB id resolved through TMDB). Arguments are validated by the caller.</summary>
    public Task<RequestOutcome> AddAsync(string kind, int? tmdbId, int? tvdbId, string? monitor, IReadOnlyList<int>? picked, TerminalSettings settings, CancellationToken ct) =>
        kind == "movie" ? AddMovieAsync(tmdbId!.Value, settings, ct) : AddSeriesAsync(tmdbId, tvdbId, monitor ?? settings.SeriesMonitor, picked, settings, ct);

    private async Task<RequestOutcome> AddMovieAsync(int tmdbId, TerminalSettings settings, CancellationToken ct)
    {
        var radarr = _radarr!;
        var lookup = await radarr.GetAsync($"/api/v3/movie/lookup/tmdb?tmdbId={tmdbId}", UpstreamJson.Default.JsonNode, ct) as JsonObject;
        if (lookup is null || DiscoverMap.Int(lookup["tmdbId"]) != tmdbId) return RequestOutcome.Fail(404, "Radarr can't find this movie");
        var title = DiscoverMap.TitleOf(lookup);
        if (DiscoverMap.InLibrary(lookup) || (await radarr.GetAsync($"/api/v3/movie?tmdbId={tmdbId}", UpstreamJson.Default.ListArrMedia, ct)).Any(m => m.TmdbId == tmdbId))
            return RequestOutcome.Fail(409, $"{title} is already in Radarr");

        var (profiles, roots) = await ChoicesAsync(radarr, ct);
        var profile = DiscoverMap.ResolveProfile(settings.MovieProfileId, profiles);
        var root = DiscoverMap.ResolveRoot(settings.MovieRootFolder, roots);
        if (profile is null || root is null) return RequestOutcome.Fail(409, PickDefaults);

        var added = await radarr.PostAsync("/api/v3/movie", (JsonNode)DiscoverMap.MovieBody(lookup, profile.Value, root),
            UpstreamJson.Default.JsonNode, UpstreamJson.Default.JsonNode, ct);
        InvalidateLibrary("movie");
        title = DiscoverMap.Str(added?["title"]) ?? title;
        return new RequestOutcome(200, new RequestResponse(title, "downloading", $"Added {title} — searching now"), "");
    }

    private async Task<RequestOutcome> AddSeriesAsync(int? tmdbId, int? tvdbId, string monitor, IReadOnlyList<int>? picked, TerminalSettings settings, CancellationToken ct)
    {
        var sonarr = _sonarr!;
        if (tvdbId is null)
        {
            if (_tmdbKey is null) return RequestOutcome.Fail(422, "This series has no TVDB id, and finding one needs TMDB_API_KEY");
            var ids = await TmdbGetAsync($"/tv/{tmdbId!.Value}/external_ids", UpstreamJson.Default.TmdbExternalIds, ct);
            if (ids.TvdbId is not > 0) return RequestOutcome.Fail(422, "TMDB knows no TVDB id for this series, so Sonarr can't add it");
            tvdbId = ids.TvdbId;
        }
        var tvdb = tvdbId.Value;

        var results = await sonarr.GetAsync($"/api/v3/series/lookup?term={Uri.EscapeDataString("tvdb:" + tvdb)}", UpstreamJson.Default.JsonNode, ct);
        var lookup = (results as JsonArray)?.OfType<JsonObject>().FirstOrDefault(o => DiscoverMap.Int(o["tvdbId"]) == tvdb);
        if (lookup is null) return RequestOutcome.Fail(404, "Sonarr can't find this series");
        var title = DiscoverMap.TitleOf(lookup);
        if (DiscoverMap.InLibrary(lookup) || (await sonarr.GetAsync($"/api/v3/series?tvdbId={tvdb}", UpstreamJson.Default.ListArrMedia, ct)).Any(s => s.TvdbId == tvdb))
            return RequestOutcome.Fail(409, $"{title} is already in Sonarr");

        if (monitor == "pick")
        {
            var have = DetailMap.LookupSeasonNumbers(lookup);
            if (picked?.FirstOrDefault(n => !have.Contains(n)) is > 0 and var absent)
                return RequestOutcome.Fail(422, $"Season {absent} doesn't exist");
        }

        var (profiles, roots) = await ChoicesAsync(sonarr, ct);
        var profile = DiscoverMap.ResolveProfile(settings.SeriesProfileId, profiles);
        var root = DiscoverMap.ResolveRoot(settings.SeriesRootFolder, roots);
        if (profile is null || root is null) return RequestOutcome.Fail(409, PickDefaults);

        var added = await sonarr.PostAsync("/api/v3/series", (JsonNode)DiscoverMap.SeriesBody(lookup, profile.Value, root, monitor, picked),
            UpstreamJson.Default.JsonNode, UpstreamJson.Default.JsonNode, ct);
        InvalidateLibrary("series");
        title = DiscoverMap.Str(added?["title"]) ?? title;
        return new RequestOutcome(200, new RequestResponse(title, "downloading", $"Added {title} — searching now"), "");
    }
}
