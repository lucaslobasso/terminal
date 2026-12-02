using System.Globalization;

namespace Terminal.Server;

/// <summary>Outcome of a delete: HTTP status for the API, files deleted, a message for the user.</summary>
public sealed record DeleteOutcome(int Status, int Deleted, string Message)
{
    public static DeleteOutcome Ok(int deleted, string message) => new(200, deleted, message);
    public static DeleteOutcome Fail(int status, string message) => new(status, 0, message);
}

/// <summary>
/// Removes media through Radarr and Sonarr, never by touching files: the *arr apps own the library, delete the
/// files, and are told not to grab the item again (import exclusion, or unmonitored episodes).
/// </summary>
public sealed class DeleteService
{
    // Path: the folder/file fallback when the provider ids do not match (ArrMatch.FindSeries/FindMovie).
    private const string ItemFields = "ProviderIds,Path";
    private readonly JellyfinApi _jf;
    private readonly Store _store;
    private readonly ILogger<DeleteService> _log;
    private readonly ArrApi? _radarr;
    private readonly ArrApi? _sonarr;

    public DeleteService(UpstreamHttp http, TerminalOptions opts, JellyfinApi jf, Store store, ILogger<DeleteService> log)
    {
        _jf = jf;
        _store = store;
        _log = log;
        if (opts.Radarr is { } r) _radarr = new ArrApi(http.Api, r, "Radarr");
        if (opts.Sonarr is { } s) _sonarr = new ArrApi(http.Api, s, "Sonarr");
    }

    public bool HasRadarr => _radarr is not null;
    public bool HasSonarr => _sonarr is not null;

    private static DeleteOutcome NotConfigured(string app) => DeleteOutcome.Fail(501, $"{app} is not configured");
    /// <summary>
    /// The item is in Jellyfin but Radarr/Sonarr does not manage it (added by hand, never imported). Terminal deletes
    /// only through the *arr apps (Jellyfin mounts the media read-only), so the message says what the admin can do.
    /// </summary>
    public static DeleteOutcome NotManaged(string app, string? title = null) => DeleteOutcome.Fail(404,
        (string.IsNullOrWhiteSpace(title) ? "Not" : $"{title} is not") +
        $" in {app}, so Terminal cannot delete it. Import it in {app} (Library Import) or delete its folder by hand.");

    /// <summary>POST /api/delete/{itemId}?scope=. The caller is an admin; their token reads Jellyfin.</summary>
    public async Task<DeleteOutcome> DeleteAsync(string itemId, string scope, JellyfinUser caller, string token, CancellationToken ct)
    {
        var item = await _jf.GetItemAsync(itemId, token, caller.Id, ItemFields, ct);
        if (item is null) return DeleteOutcome.Fail(404, "Item not found in Jellyfin");

        var outcome = (scope, item.Type) switch
        {
            ("item", "Movie") => await DeleteMovieAsync(item, ct),
            ("item", "Episode") => await DeleteEpisodesAsync(item.SeriesId, token, caller.Id, all => ArrMatch.EpisodesFor(all, item), false, ct),
            ("item", _) => DeleteOutcome.Fail(400, "scope=item needs a movie or an episode"),
            ("season", "Season") when item.IndexNumber is { } n => await DeleteSeasonAsync(item.SeriesId, n, token, caller.Id, ct),
            ("season", "Episode") when item.ParentIndexNumber is { } n => await DeleteSeasonAsync(item.SeriesId, n, token, caller.Id, ct),
            ("season", _) => DeleteOutcome.Fail(400, "scope=season needs a season or an episode"),
            ("watched", "Series") => await DeleteWatchedAsync(item, caller.Id, token, ct),
            ("watched", _) => DeleteOutcome.Fail(400, "scope=watched needs a series"),
            ("series", "Series") => await DeleteSeriesAsync(item.Id, token, caller.Id, ct),
            ("series", "Season" or "Episode") when item.SeriesId is not null => await DeleteSeriesAsync(item.SeriesId, token, caller.Id, ct),
            ("series", _) => DeleteOutcome.Fail(400, "scope=series needs a series"),
            _ => DeleteOutcome.Fail(400, "scope must be item, season, series or watched"),
        };

        // The container logs at Warning level; manual deletes are rare and worth seeing in `docker logs`.
        if (outcome.Status == 200)
            _log.LogWarning("Delete {Scope} {Item} by {User}: {Message}", scope, Title(item), caller.Id, outcome.Message);
        else
            _log.LogWarning("Delete {Scope} {Item} by {User} failed ({Status}): {Message}", scope, Title(item), caller.Id, outcome.Status, outcome.Message);

        if (outcome.Status == 200)
        {
            var (title, kind) = Describe(item, scope);
            _store.LogRemoval(item.Id, title, kind, "manual", caller.Id, DateTimeOffset.UtcNow);
            await _jf.RefreshLibraryAsync(_jf.ApiKey ?? token, ct);
        }
        return outcome;
    }

    /// <summary>The auto-remove job: one played movie or episode, read with the API key. Does not refresh Jellyfin.</summary>
    public async Task<DeleteOutcome> RemovePlayedAsync(JfItem item, string apiKey, string ownerId, CancellationToken ct)
    {
        var outcome = item.Type switch
        {
            "Movie" => await DeleteMovieAsync(item, ct),
            // Shared multi-episode files are kept unless every episode in them is due.
            // With the API key Jellyfin answers GET /Items/{id} with 400 unless a userId is given.
            "Episode" => await DeleteEpisodesAsync(item.SeriesId, apiKey, ownerId, all => ArrMatch.EpisodesFor(all, item), true, ct),
            _ => DeleteOutcome.Fail(400, "only movies and episodes are auto-removed"),
        };
        if (outcome.Status == 200 && outcome.Deleted > 0)
            _store.LogRemoval(item.Id, Title(item), item.Type == "Movie" ? "movie" : "episode", "auto", ownerId, DateTimeOffset.UtcNow);
        return outcome;
    }

    public static string Title(JfItem item) => item.Type == "Episode"
        ? $"{item.SeriesName} S{item.ParentIndexNumber ?? 0:00}E{item.IndexNumber ?? 0:00} {item.Name}".Trim()
        : item.Name ?? item.Id;

    private static (string Title, string Kind) Describe(JfItem item, string scope) => scope switch
    {
        "item" => (Title(item), item.Type == "Movie" ? "movie" : "episode"),
        "season" => ($"{item.SeriesName ?? item.Name} season {(item.Type == "Season" ? item.IndexNumber : item.ParentIndexNumber)}", "season"),
        "watched" => ($"{item.Name} (watched episodes)", "series"),
        _ => (item.Type == "Series" ? item.Name ?? item.Id : item.SeriesName ?? item.Id, "series"),
    };

    // ---- Radarr ----

    private async Task<DeleteOutcome> DeleteMovieAsync(JfItem movie, CancellationToken ct)
    {
        if (_radarr is null) return NotConfigured("Radarr");
        var match = await FindMovieAsync(movie, ct);
        if (match is null) return NotManaged("Radarr", movie.Name);
        var gone = await _radarr.DeleteAsync($"/api/v3/movie/{match.Id}?deleteFiles=true&addImportExclusion=true", ct);
        if (!gone) return NotManaged("Radarr", movie.Name);
        return DeleteOutcome.Ok(1, $"Deleted {match.Title ?? movie.Name} from Radarr");
    }

    private async Task<RadarrMovie?> FindMovieAsync(JfItem movie, CancellationToken ct)
    {
        var tmdb = ArrMatch.ParseInt(movie.Provider("Tmdb"));
        var imdb = movie.Provider("Imdb");
        if (tmdb is { } t)
        {
            var hit = ArrMatch.FindMovie(await _radarr!.GetAsync($"/api/v3/movie?tmdbId={t}", UpstreamJson.Default.ListRadarrMovie, ct), t, null);
            if (hit is not null) return hit;
        }
        if (imdb is null && movie.Path is null) return null;
        return ArrMatch.FindMovie(await _radarr!.GetAsync("/api/v3/movie", UpstreamJson.Default.ListRadarrMovie, ct), null, imdb, movie.Path);
    }

    // ---- Sonarr ----

    private async Task<(SonarrSeries? Series, DeleteOutcome? Error)> FindSeriesAsync(string? seriesId, string token, string? userId, CancellationToken ct)
    {
        if (_sonarr is null) return (null, NotConfigured("Sonarr"));
        if (seriesId is null) return (null, NotManaged("Sonarr"));
        var series = await _jf.GetItemAsync(seriesId, token, userId, ItemFields, ct);
        if (series is null) return (null, DeleteOutcome.Fail(404, "Series not found in Jellyfin"));

        var tvdb = ArrMatch.ParseInt(series.Provider("Tvdb"));
        var tmdb = ArrMatch.ParseInt(series.Provider("Tmdb"));
        var imdb = series.Provider("Imdb");
        SonarrSeries? hit = null;
        if (tvdb is { } t)
            hit = ArrMatch.FindSeries(await _sonarr.GetAsync($"/api/v3/series?tvdbId={t}", UpstreamJson.Default.ListSonarrSeries, ct), t, null);
        // Not found by TVDB id: the whole list, by TMDb id, IMDb id or the series folder name.
        if (hit is null && (tvdb is not null || tmdb is not null || imdb is not null || series.Path is not null))
            hit = ArrMatch.FindSeries(await _sonarr.GetAsync("/api/v3/series", UpstreamJson.Default.ListSonarrSeries, ct), tvdb, imdb, tmdb, series.Path);
        return hit is null ? (null, NotManaged("Sonarr", series.Name)) : (hit, null);
    }

    private Task<List<SonarrEpisode>> EpisodesAsync(SonarrSeries s, CancellationToken ct) =>
        _sonarr!.GetAsync($"/api/v3/episode?seriesId={s.Id}", UpstreamJson.Default.ListSonarrEpisode, ct);

    private async Task<DeleteOutcome> DeleteEpisodesAsync(string? seriesId, string token, string? userId,
        Func<List<SonarrEpisode>, List<SonarrEpisode>> choose, bool onlyWhollyChosen, CancellationToken ct)
    {
        var (series, error) = await FindSeriesAsync(seriesId, token, userId, ct);
        if (error is not null) return error;
        var all = await EpisodesAsync(series!, ct);
        var chosen = choose(all);
        if (chosen.Count == 0) return DeleteOutcome.Fail(404, $"Sonarr has no matching episodes in {series!.Title}, so Terminal cannot delete them");
        return await ApplyAsync(series!, all, chosen, onlyWhollyChosen, ct);
    }

    private async Task<DeleteOutcome> DeleteSeasonAsync(string? seriesId, int season, string token, string userId, CancellationToken ct) =>
        await DeleteEpisodesAsync(seriesId, token, userId, all => all.Where(e => e.SeasonNumber == season).ToList(), false, ct);

    private async Task<DeleteOutcome> DeleteWatchedAsync(JfItem series, string userId, string token, CancellationToken ct)
    {
        if (_sonarr is null) return NotConfigured("Sonarr");
        var played = await _jf.QueryItemsAsync(
            $"userId={Uri.EscapeDataString(userId)}&parentId={Uri.EscapeDataString(series.Id)}&recursive=true&includeItemTypes=Episode&isPlayed=true&enableImages=false",
            token, ct);
        if (played.Count == 0) return DeleteOutcome.Ok(0, "No watched episodes to delete");
        return await DeleteEpisodesAsync(series.Id, token, userId,
            all => played.SelectMany(p => ArrMatch.EpisodesFor(all, p)).DistinctBy(e => e.Id).ToList(), true, ct);
    }

    private async Task<DeleteOutcome> DeleteSeriesAsync(string seriesId, string token, string userId, CancellationToken ct)
    {
        var (series, error) = await FindSeriesAsync(seriesId, token, userId, ct);
        if (error is not null) return error;
        var gone = await _sonarr!.DeleteAsync($"/api/v3/series/{series!.Id}?deleteFiles=true&addImportListExclusion=true", ct);
        if (!gone) return NotManaged("Sonarr", series.Title);
        return DeleteOutcome.Ok(1, $"Deleted {series.Title} from Sonarr");
    }

    private async Task<DeleteOutcome> ApplyAsync(SonarrSeries series, List<SonarrEpisode> all, List<SonarrEpisode> chosen, bool onlyWhollyChosen, CancellationToken ct)
    {
        var (files, unmonitor) = ArrMatch.Plan(all, chosen, onlyWhollyChosen);
        var deleted = 0;
        foreach (var fileId in files)
            if (await _sonarr!.DeleteAsync($"/api/v3/episodefile/{fileId}", ct)) deleted++;
        if (unmonitor.Count > 0)
            await _sonarr!.PutAsync("/api/v3/episode/monitor", new EpisodeMonitorBody(unmonitor, false), UpstreamJson.Default.EpisodeMonitorBody, ct);

        _log.LogInformation("Sonarr {Series}: deleted {Files} episode files, unmonitored {Episodes} episodes", series.Title, deleted, unmonitor.Count);
        var message = deleted == 0
            ? $"No episode files to delete in {series.Title}; {unmonitor.Count} episode(s) unmonitored"
            : string.Create(CultureInfo.InvariantCulture, $"Deleted {deleted} episode file(s) from {series.Title}");
        return DeleteOutcome.Ok(deleted, message);
    }
}
