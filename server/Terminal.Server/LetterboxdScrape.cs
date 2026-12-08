using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Terminal.Server;

// Letterboxd watchlist + auto-download list scrape (no API: public HTML pages, about one request a second), the cached
// film details, GET /api/letterboxd/watchlist and the Radarr list feed GET /api/letterboxd/radarr-list.

/// <summary>
/// A film page's details. TmdbType movie|tv (null when the page has no TMDB link); AvgRating 0-5 (null when unrated);
/// Poster an https URL; FetchedAt ISO UTC.
/// </summary>
public sealed record LetterboxdFilmInfo(string Slug, int? TmdbId, string? TmdbType, string? Title, int? Year, double? AvgRating,
    string? Poster, string? ImdbId, string? Overview = null, bool Anime = false, string? FetchedAt = null);

/// <summary>Scrape progress. Phase idle|lists|films; Error is the last run's problem (null when it went fine).</summary>
public sealed record LetterboxdScrapeStatus(bool Running, string Phase, int Done, int Total, string? Error, string? FinishedAt);

/// <summary>
/// A watchlist film for the Search screen: DiscoverItem's fields (same names, so the client reuses its cards, Add and
/// progress) plus the Letterboxd ones. AddedRank 0 = newest added; OnList = also on the auto-download list.
/// </summary>
public sealed record LetterboxdWatchItem(string Kind, string Title, int? Year, string? Overview, string? PosterUrl, int? TmdbId, int? TvdbId,
    string State, DownloadProgress? Progress, bool Anime, string Slug, double? LetterboxdRating, int AddedRank, bool OnList,
    string LetterboxdUri, string? JellyfinId)
{
    /// <summary>See <see cref="DiscoverItem.StreamingOn"/> (from the provider cache; misses fill in on a later load).</summary>
    public IReadOnlyList<string> StreamingOn { get; init; } = [];
    /// <summary>See <see cref="DiscoverItem.TmdbRating"/> (cache only; misses fill in on a later load).</summary>
    public double? TmdbRating { get; init; }
}

public sealed record LetterboxdWatchlistResponse(List<LetterboxdWatchItem> Items);

/// <summary>Radarr's "StevenLu custom" list item shape, as the letterboxd-list-radarr proxy served it.</summary>
public sealed record RadarrListItem(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("imdb_id")] string? ImdbId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("release_year")] string? ReleaseYear,
    [property: JsonPropertyName("clean_title")] string CleanTitle,
    [property: JsonPropertyName("adult")] bool Adult);

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(LetterboxdWatchlistResponse))]
[JsonSerializable(typeof(List<RadarrListItem>))]
internal sealed partial class LetterboxdScrapeJson : JsonSerializerContext;

/// <summary>TMDB /movie/{id} or /tv/{id} (only what the watchlist reads).</summary>
public sealed class TmdbTitleDetail
{
    public int Id { get; set; }
    public string? Title { get; set; }
    public string? Name { get; set; }
    public string? Overview { get; set; }
    [JsonPropertyName("poster_path")] public string? PosterPath { get; set; }
    [JsonPropertyName("release_date")] public string? ReleaseDate { get; set; }
    [JsonPropertyName("first_air_date")] public string? FirstAirDate { get; set; }
    [JsonPropertyName("imdb_id")] public string? ImdbId { get; set; }
    [JsonPropertyName("original_language")] public string? OriginalLanguage { get; set; }
    [JsonPropertyName("origin_country")] public List<string>? OriginCountry { get; set; }
    public List<TmdbGenre>? Genres { get; set; }
}

public sealed class TmdbGenre
{
    public int Id { get; set; }
}

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true,
    NumberHandling = JsonNumberHandling.AllowReadingFromString)]
[JsonSerializable(typeof(TmdbTitleDetail))]
internal sealed partial class LetterboxdTmdbJson : JsonSerializerContext;

/// <summary>Pure parsing of Letterboxd HTML pages (grids of posters and film pages).</summary>
public static partial class LetterboxdHtml
{
    [GeneratedRegex("""data-item-slug="([^"]+)"[^>]*?""")]
    private static partial Regex ItemSlug();

    [GeneratedRegex("""/page/(\d{1,4})/["']""")]
    private static partial Regex PageLink();

    [GeneratedRegex("""data-tmdb-id="(\d{1,9})""")]
    private static partial Regex TmdbId();

    [GeneratedRegex("""data-tmdb-type="([a-z]+)""")]
    private static partial Regex TmdbType();

    [GeneratedRegex("""content="(\d(?:\.\d+)?) out of 5""")]
    private static partial Regex AverageMeta();

    [GeneratedRegex(""""ratingValue"\s*:\s*(\d(?:\.\d+)?)"""")]
    private static partial Regex RatingValue();

    [GeneratedRegex("""<meta property="og:title" content="([^"]*)""")]
    private static partial Regex OgTitle();

    [GeneratedRegex("""/films/year/(\d{4})/""")]
    private static partial Regex YearLink();

    [GeneratedRegex(""""image"\s*:\s*"(https?:[^"]+)"""")]
    private static partial Regex LdImage();

    [GeneratedRegex("""imdb\.com/title/(tt\d{1,10})""")]
    private static partial Regex Imdb();

    [GeneratedRegex("""^(.*\S)\s+\((\d{4})\)$""")]
    private static partial Regex NameYear();

    /// <summary>A Letterboxd film or list slug: 1-200 of a-z, 0-9 and dashes.</summary>
    public static bool ValidSlug(string? s) => s is { Length: >= 1 and <= 200 } && s.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '-');

    /// <summary>The film slugs of a poster grid page in page order (duplicates dropped) and the highest page number linked.</summary>
    public static (List<string> Slugs, int LastPage) Grid(string html)
    {
        var slugs = new List<string>();
        var seen = new HashSet<string>();
        foreach (Match m in ItemSlug().Matches(html))
        {
            var slug = WebUtility.HtmlDecode(m.Groups[1].Value);
            if (ValidSlug(slug) && seen.Add(slug)) slugs.Add(slug);
        }
        var last = 1;
        foreach (Match m in PageLink().Matches(html))
            if (int.TryParse(m.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n > last) last = n;
        return (slugs, last);
    }

    /// <summary>"Avatar (2009)" -> ("Avatar", 2009); no year -> (name, null).</summary>
    public static (string? Title, int? Year) SplitNameYear(string? s)
    {
        s = s?.Trim();
        if (string.IsNullOrEmpty(s)) return (null, null);
        var m = NameYear().Match(s);
        return m.Success ? (m.Groups[1].Value, LetterboxdValues.Year(m.Groups[2].Value)) : (s, null);
    }

    /// <summary>Details from a film page (/film/&lt;slug&gt;/). Missing parts are null.</summary>
    public static LetterboxdFilmInfo Film(string slug, string html)
    {
        int? tmdb = TmdbId().Match(html) is { Success: true } t && int.TryParse(t.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var id)
            && LetterboxdValues.ValidTmdb(id) ? id : null;
        var type = TmdbType().Match(html) is { Success: true } ty && ty.Groups[1].Value is "movie" or "tv" ? ty.Groups[1].Value : null;
        var (title, year) = SplitNameYear(OgTitle().Match(html) is { Success: true } o ? WebUtility.HtmlDecode(o.Groups[1].Value) : null);
        year ??= YearLink().Match(html) is { Success: true } y ? LetterboxdValues.Year(y.Groups[1].Value) : null;
        var rating = AverageMeta().Match(html) is { Success: true } a ? Average(a.Groups[1].Value)
            : RatingValue().Match(html) is { Success: true } r ? Average(r.Groups[1].Value) : null;
        var poster = LdImage().Match(html) is { Success: true } p ? DiscoverMap.Https(p.Groups[1].Value.Replace("\\/", "/")) : null;
        var imdb = Imdb().Match(html) is { Success: true } i ? i.Groups[1].Value : null;
        return new LetterboxdFilmInfo(slug, tmdb, tmdb is null ? null : type ?? "movie", LetterboxdValues.Text(title, 300), year, rating, poster, imdb);
    }

    private static double? Average(string s) =>
        double.TryParse(s, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var v) && v is >= 0 and <= 5 ? Math.Round(v, 2) : null;
}

/// <summary>The Letterboxd film URL of a slug.</summary>
public static class LetterboxdLinks
{
    /// <summary>A desktop browser User-Agent: Letterboxd answers it (a bot-like one may be refused).</summary>
    public const string UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    public static string Film(string slug) => $"{LetterboxdSync.LetterboxdBase}/film/{slug}/";

    public static HttpRequestMessage Get(string url)
    {
        var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.TryAddWithoutValidation("User-Agent", UserAgent);
        req.Headers.TryAddWithoutValidation("Accept", "text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.9,*/*;q=0.8");
        req.Headers.TryAddWithoutValidation("Accept-Language", "en-US,en;q=0.9");
        return req;
    }
}

/// <summary>TMDB GET with the key handling of RequestService (32 hex = v3 ?api_key=, else a v4 Bearer token).</summary>
internal static class LetterboxdTmdb
{
    public static async Task<T> GetAsync<T>(UpstreamHttp http, string key, string pathAndQuery, System.Text.Json.Serialization.Metadata.JsonTypeInfo<T> type, CancellationToken ct)
    {
        const string service = "TMDB";
        var url = RequestService.TmdbBase + pathAndQuery;
        var v3 = DiscoverMap.IsTmdbV3Key(key);
        if (v3) url += (url.Contains('?') ? "&" : "?") + "api_key=" + Uri.EscapeDataString(key);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!v3) req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + key);
        req.Headers.TryAddWithoutValidation("Accept", "application/json");
        using var res = await Http.SendAsync(http.Api, req, service, ct);
        Http.EnsureOk(res, service);
        return await Http.ReadAsync(res, type, service, ct);
    }
}

/// <summary>
/// Reads the owner's Letterboxd watchlist and auto-download list (letterboxdList) page by page, then film pages for
/// details: every film without details, plus at most <see cref="RefreshCap"/> whose details are older than 14 days.
/// One run at a time; about one Letterboxd request a second.
/// </summary>
public sealed class LetterboxdScraper(UpstreamHttp http, Store store, TerminalOptions opts, IHostApplicationLifetime life, ILogger<LetterboxdScraper> log)
{
    public const int RefreshCap = 200;
    public const int MaxPages = 100;
    public static readonly TimeSpan RatingAge = TimeSpan.FromDays(14);
    private const string Service = "Letterboxd";

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Lock _lock = new();
    private LetterboxdScrapeStatus _status = new(false, "idle", 0, 0, null, null);

    /// <summary>Pause between Letterboxd requests (tests set zero).</summary>
    public TimeSpan Delay { get; set; } = TimeSpan.FromSeconds(1);

    public LetterboxdScrapeStatus Status { get { lock (_lock) return _status; } }

    private void Set(Func<LetterboxdScrapeStatus, LetterboxdScrapeStatus> change) { lock (_lock) _status = change(_status); }

    /// <summary>Starts a run in the background (the app's stopping token, not a request's). False when one is running.</summary>
    public bool Start()
    {
        if (!_gate.Wait(0)) return false;
        Set(s => s with { Running = true, Phase = "lists", Done = 0, Total = 0 });
        _ = Task.Run(async () =>
        {
            try { await CoreAsync(life.ApplicationStopping); }
            finally { _gate.Release(); }
        });
        return true;
    }

    /// <summary>One run, awaited (the daily job). False when one is already running.</summary>
    public async Task<bool> RunAsync(CancellationToken ct)
    {
        if (!await _gate.WaitAsync(0, ct)) return false;
        try
        {
            Set(s => s with { Running = true, Phase = "lists", Done = 0, Total = 0 });
            await CoreAsync(ct);
            return true;
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task CoreAsync(CancellationToken ct)
    {
        string? error = null;
        var requests = 0;
        try
        {
            var s = store.GetLetterboxdSettings();
            if (s.LetterboxdUser.Length == 0) throw new UpstreamException("no Letterboxd username is set");
            var user = s.LetterboxdUser.ToLowerInvariant();

            var watchlist = await GridAsync($"/{user}/watchlist/", () => requests++, ct)
                            ?? throw new UpstreamException($"Letterboxd has no watchlist for '{user}' (or it is private)");
            store.ReplaceLetterboxdMembership(list: false, watchlist);
            var list = await GridAsync($"/{user}/list/{s.LetterboxdList}/", () => requests++, ct);
            if (list is null) error = $"Letterboxd has no list '{s.LetterboxdList}' for '{user}'";
            store.ReplaceLetterboxdMembership(list: true, list ?? []);

            var todo = store.LetterboxdFilmsToFetch(DateTimeOffset.UtcNow - RatingAge, RefreshCap);
            Set(st => st with { Phase = "films", Done = 0, Total = todo.Count });
            var failed = 0;
            foreach (var slug in todo)
            {
                if (requests++ > 0) await Pause(ct);
                try
                {
                    var info = await FilmAsync(slug, ct);
                    store.UpsertLetterboxdFilm(info with { FetchedAt = Iso.Format(DateTimeOffset.UtcNow) });
                }
                catch (UpstreamException e)
                {
                    if (failed++ == 0) log.LogWarning("Letterboxd film {Slug} failed: {Error}", slug, e.Message);
                }
                Set(st => st with { Done = st.Done + 1 });
            }
            if (failed > 0) error ??= $"{failed} film page(s) failed";
        }
        catch (UpstreamException e)
        {
            error = e.Message;
            log.LogWarning("Letterboxd scrape failed: {Error}", e.Message);
        }
        catch (OperationCanceledException)
        {
            error = "stopped";
        }
        finally
        {
            Set(st => st with { Running = false, Phase = "idle", Error = error, FinishedAt = Iso.Format(DateTimeOffset.UtcNow) });
        }
    }

    private Task Pause(CancellationToken ct) => Delay > TimeSpan.Zero ? Task.Delay(Delay, ct) : Task.CompletedTask;

    /// <summary>All slugs of a grid (page 1, then page/2/ ... up to the last page linked). Null when page 1 is a 404.</summary>
    private async Task<List<string>?> GridAsync(string path, Action counted, CancellationToken ct)
    {
        var all = new List<string>();
        var seen = new HashSet<string>();
        var last = 1;
        for (var page = 1; page <= Math.Min(last, MaxPages); page++)
        {
            if (page > 1) await Pause(ct);
            counted();
            var html = await GetHtmlAsync(LetterboxdSync.LetterboxdBase + path + (page == 1 ? "" : $"page/{page}/"), ct);
            if (html is null) { if (page == 1) return null; break; }
            var (slugs, lastPage) = LetterboxdHtml.Grid(html);
            foreach (var slug in slugs) if (seen.Add(slug)) all.Add(slug);
            if (page == 1) last = lastPage;
            if (slugs.Count == 0) break;
        }
        return all;
    }

    private async Task<LetterboxdFilmInfo> FilmAsync(string slug, CancellationToken ct)
    {
        var html = await GetHtmlAsync(LetterboxdLinks.Film(slug), ct);
        if (html is null) return new LetterboxdFilmInfo(slug, null, null, null, null, null, null, null);
        var info = LetterboxdHtml.Film(slug, html);
        if (opts.TmdbApiKey is not { } key || info.TmdbId is not { } id) return info;
        try
        {
            var d = await LetterboxdTmdb.GetAsync(http, key, $"/{(info.TmdbType == "tv" ? "tv" : "movie")}/{id}", LetterboxdTmdbJson.Default.TmdbTitleDetail, ct);
            var item = new TmdbItem
            {
                Id = d.Id, Title = d.Title, Name = d.Name, GenreIds = d.Genres?.Select(g => g.Id).ToList(),
                OriginalLanguage = d.OriginalLanguage, OriginCountry = d.OriginCountry,
            };
            return info with
            {
                Title = info.Title ?? LetterboxdValues.Text(d.Title ?? d.Name, 300),
                Poster = DiscoverMap.TmdbPoster(d.PosterPath) ?? info.Poster,
                ImdbId = info.ImdbId ?? (d.ImdbId is { } im && im.StartsWith("tt", StringComparison.Ordinal) ? im : null),
                Overview = LetterboxdValues.Text(d.Overview, 2000),
                Anime = DiscoverMap.IsAnime(item),
            };
        }
        catch (UpstreamException)
        {
            return info; // details without TMDB extras; the Letterboxd poster stays
        }
    }

    /// <summary>The page body, or null on a 404.</summary>
    private async Task<string?> GetHtmlAsync(string url, CancellationToken ct)
    {
        using var req = LetterboxdLinks.Get(url);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        if (res.StatusCode == HttpStatusCode.NotFound) return null;
        Http.EnsureOk(res, Service);
        return await res.Content.ReadAsStringAsync(ct);
    }
}

/// <summary>Builds the watchlist rows and the Radarr list from the stored scrape. Pure.</summary>
public static class LetterboxdLists
{
    /// <summary>
    /// Watchlist films with a TMDB id, in Letterboxd order, minus movies the owner logged (by TMDB id). Kind movie|series.
    /// </summary>
    public static List<(string Kind, LetterboxdFilmInfo Film, int Rank, bool OnList)> Watchlist(
        IReadOnlyList<string> watchlist, IReadOnlyCollection<string> list, IReadOnlyDictionary<string, LetterboxdFilmInfo> films, IReadOnlySet<int> loggedMovies)
    {
        var onList = list.ToHashSet();
        var rows = new List<(string, LetterboxdFilmInfo, int, bool)>();
        for (var i = 0; i < watchlist.Count; i++)
        {
            if (!films.TryGetValue(watchlist[i], out var f) || f.TmdbId is not { } id) continue;
            var kind = f.TmdbType == "tv" ? "series" : "movie";
            if (kind == "movie" && loggedMovies.Contains(id)) continue;
            rows.Add((kind, f, i, onList.Contains(f.Slug)));
        }
        return rows;
    }

    /// <summary>
    /// Sort added (Letterboxd order, newest added first), rating (Letterboxd average, unrated last), name (A-Z) or
    /// released (newest year first, unknown last). Ties keep the added order.
    /// </summary>
    public static List<LetterboxdWatchItem> Sort(IEnumerable<LetterboxdWatchItem> items, string sort) => sort switch
    {
        // Letterboxd for films, TMDB (0-10, halved onto the same 0-5 scale) when Letterboxd has none (shows).
        "rating" => items.OrderByDescending(i => i.LetterboxdRating ?? (i.TmdbRating is { } t ? t / 2 : -1)).ThenBy(i => i.AddedRank).ToList(),
        "name" => items.OrderBy(i => i.Title, StringComparer.OrdinalIgnoreCase).ThenBy(i => i.AddedRank).ToList(),
        "released" => items.OrderByDescending(i => i.Year ?? -1).ThenBy(i => i.AddedRank).ToList(),
        _ => items.OrderBy(i => i.AddedRank).ToList(),
    };

    public static bool IsSort(string sort) => sort is "added" or "rating" or "name" or "released";

    /// <summary>The TMDB ids of the auto-download list's movies, in list order, each once.</summary>
    public static List<int> RadarrMovieIds(IReadOnlyList<string> list, IReadOnlyDictionary<string, LetterboxdFilmInfo> films) =>
        list.Select(slug => films.TryGetValue(slug, out var f) && f.TmdbType == "movie" ? f.TmdbId : null).OfType<int>().Distinct().ToList();

    /// <summary>
    /// The auto-download list's movies (TV has no place in Radarr) as Radarr list items, in list order, minus the ones on
    /// the household's streaming services (<paramref name="streaming"/>: TMDB ids; they need no download).
    /// </summary>
    public static List<RadarrListItem> Radarr(IReadOnlyList<string> list, IReadOnlyDictionary<string, LetterboxdFilmInfo> films,
        IReadOnlySet<int>? streaming = null)
    {
        var items = new List<RadarrListItem>();
        var seen = new HashSet<int>();
        foreach (var slug in list)
        {
            if (!films.TryGetValue(slug, out var f) || f.TmdbId is not { } id || f.TmdbType != "movie" || !seen.Add(id)) continue;
            if (streaming?.Contains(id) == true) continue;
            items.Add(new RadarrListItem(id, f.ImdbId, f.Title ?? slug, f.Year?.ToString(CultureInfo.InvariantCulture), $"/film/{slug}/", false));
        }
        return items;
    }

    public static string NewFeedToken() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(24));

    public static bool SameToken(string? given, string? stored) =>
        !string.IsNullOrEmpty(given) && !string.IsNullOrEmpty(stored)
        && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), Encoding.UTF8.GetBytes(stored));
}
