using System.Text.Json;
using System.Text.Json.Nodes;

namespace Terminal.Server;

/// <summary>Result of a service call that can fail with an HTTP status and message.</summary>
public sealed record ServiceOutcome<T>(int Status, T? Value, string Message) where T : class
{
    public static ServiceOutcome<T> Ok(T value) => new(200, value, "");
    public static ServiceOutcome<T> Fail(int status, string message) => new(status, null, message);
}

/// <summary>Download progress (Arr queue), the downloads list, the detail page of a Search title, recaps and cancelling.</summary>
public sealed partial class RequestService
{
    private static readonly TimeSpan QueueTtl = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan DetailTtl = TimeSpan.FromMinutes(10);
    private const int QueuePageSize = 200;

    private readonly Dictionary<string, (DateTimeOffset At, List<ArrQueueRecord> Records)> _queues = [];
    private readonly Dictionary<string, (DateTimeOffset At, JsonObject Node)> _lookups = [];
    private readonly Dictionary<string, (DateTimeOffset At, DetailParts? Tmdb, TrailerRef? Yt)> _extras = [];

    private static string ArrName(string kind) => kind == "movie" ? "Radarr" : "Sonarr";
    private static string Noun(string kind) => kind == "movie" ? "movie" : "series";
    private static bool HasFiles(string kind, ArrMedia m) => kind == "movie" ? m.HasFile : m.Statistics?.EpisodeFileCount > 0;

    // ---- Queue and progress ----

    private async Task<List<ArrQueueRecord>> QueueAsync(string kind, bool fresh, CancellationToken ct)
    {
        if (!fresh)
            lock (_lock)
                if (_queues.TryGetValue(kind, out var hit) && DateTimeOffset.UtcNow - hit.At < QueueTtl) return hit.Records;
        var arr = For(kind) ?? throw new UpstreamException($"{ArrName(kind)} is not configured");
        var url = kind == "movie"
            ? $"/api/v3/queue?page=1&pageSize={QueuePageSize}&includeUnknownMovieItems=false"
            : $"/api/v3/queue?page=1&pageSize={QueuePageSize}&includeUnknownSeriesItems=false";
        var records = (await arr.GetAsync(url, UpstreamJson.Default.ArrQueuePage, ct)).Records;
        lock (_lock) _queues[kind] = (DateTimeOffset.UtcNow, records);
        return records;
    }

    /// <summary>The queue, or null when it cannot be read (progress is then left out rather than guessed).</summary>
    private async Task<List<ArrQueueRecord>?> TryQueueAsync(string kind, CancellationToken ct)
    {
        try
        {
            return await QueueAsync(kind, false, ct);
        }
        catch (UpstreamException)
        {
            return null;
        }
    }

    /// <summary>Sets Progress on items that are in an Arr app without files; one queue read per app.</summary>
    private async Task<List<DiscoverItem>> WithProgressAsync(List<(string Kind, ArrMedia Media, DiscoverItem Item)> found, CancellationToken ct)
    {
        var queues = new Dictionary<string, List<ArrQueueRecord>?>();
        foreach (var kind in found.Where(f => f.Media.Id > 0 && !HasFiles(f.Kind, f.Media)).Select(f => f.Kind).Distinct())
            queues[kind] = await TryQueueAsync(kind, ct);
        var now = DateTimeOffset.UtcNow;
        return found.Select(f => queues.GetValueOrDefault(f.Kind) is { } q ? f.Item with { Progress = ProgressMap.For(f.Kind, f.Media, q, now) } : f.Item)
            .ToList();
    }

    /// <summary>Everything Radarr/Sonarr is working on, newest first. One failing app is skipped; all failing throws.</summary>
    public async Task<List<DiscoverItem>> DownloadsAsync(CancellationToken ct)
    {
        var all = new List<(DateTimeOffset Added, DiscoverItem Item)>();
        UpstreamException? failure = null;
        var ok = 0;
        foreach (var kind in new[] { "movie", "series" })
        {
            if (For(kind) is null) continue;
            try
            {
                var library = LibraryAsync(kind, ct);
                var queue = QueueAsync(kind, false, ct);
                all.AddRange(ProgressMap.Downloads(kind, await library, await queue, DateTimeOffset.UtcNow));
                ok++;
            }
            catch (UpstreamException e)
            {
                failure ??= e;
            }
        }
        if (ok == 0 && failure is not null) throw failure;
        return await EnrichAsync(all.OrderByDescending(x => x.Added).Select(x => x.Item).ToList(), fetchProviders: true, ct);
    }

    // ---- Finding a title in Radarr/Sonarr ----

    private sealed record Found(JsonObject Node, ArrMedia Media);

    private static Found? ToFound(JsonObject? node, bool inLibrary)
    {
        if (node is null) return null;
        var media = node.Deserialize(UpstreamJson.Default.ArrMedia);
        if (media is null) return null;
        if (!inLibrary)
        {
            // The library query said it is not there; a lookup's own id/hasFile is not trusted.
            media.Id = 0;
            media.HasFile = false;
            media.Statistics = null;
        }
        return new Found(node, media);
    }

    private JsonObject? CachedLookup(string key)
    {
        lock (_lock) return _lookups.TryGetValue(key, out var hit) && DateTimeOffset.UtcNow - hit.At < DetailTtl ? hit.Node : null;
    }

    private void CacheLookup(string key, JsonObject node)
    {
        lock (_lock) _lookups[key] = (DateTimeOffset.UtcNow, node);
    }

    private async Task<JsonObject?> MovieLookupAsync(int tmdbId, CancellationToken ct)
    {
        var key = "movie:" + tmdbId;
        if (CachedLookup(key) is { } hit) return hit;
        var node = await _radarr!.GetOrNullAsync($"/api/v3/movie/lookup/tmdb?tmdbId={tmdbId}", UpstreamJson.Default.JsonNode, ct) as JsonObject;
        if (node is null || DiscoverMap.Int(node["tmdbId"]) != tmdbId) return null;
        CacheLookup(key, node);
        return node;
    }

    private async Task<JsonObject?> SeriesLookupAsync(int tvdbId, CancellationToken ct)
    {
        var key = "series:" + tvdbId;
        if (CachedLookup(key) is { } hit) return hit;
        var results = await _sonarr!.GetAsync($"/api/v3/series/lookup?term={Uri.EscapeDataString("tvdb:" + tvdbId)}", UpstreamJson.Default.JsonNode, ct);
        var node = (results as JsonArray)?.OfType<JsonObject>().FirstOrDefault(o => DiscoverMap.Int(o["tvdbId"]) == tvdbId);
        if (node is null) return null;
        CacheLookup(key, node);
        return node;
    }

    /// <summary>A movie: the Radarr library entry when there is one, else Radarr's lookup.</summary>
    private async Task<Found?> FindMovieAsync(int tmdbId, CancellationToken ct)
    {
        var lib = await _radarr!.GetAsync($"/api/v3/movie?tmdbId={tmdbId}", UpstreamJson.Default.JsonNode, ct) as JsonArray;
        var own = lib?.OfType<JsonObject>().FirstOrDefault(o => DiscoverMap.Int(o["tmdbId"]) == tmdbId);
        return own is not null ? ToFound(own, true) : ToFound(await MovieLookupAsync(tmdbId, ct), false);
    }

    /// <summary>A series: the Sonarr library entry when there is one, else Sonarr's lookup.</summary>
    private async Task<Found?> FindSeriesAsync(int tvdbId, CancellationToken ct)
    {
        var lib = await _sonarr!.GetAsync($"/api/v3/series?tvdbId={tvdbId}", UpstreamJson.Default.JsonNode, ct) as JsonArray;
        var own = lib?.OfType<JsonObject>().FirstOrDefault(o => DiscoverMap.Int(o["tvdbId"]) == tvdbId);
        return own is not null ? ToFound(own, true) : ToFound(await SeriesLookupAsync(tvdbId, ct), false);
    }

    /// <summary>The TVDB id of a series known by TMDB id: from the Sonarr library (v4 stores tmdbId), else TMDB external_ids.</summary>
    private async Task<(int? TvdbId, string? Why)> ResolveTvdbAsync(int tmdbId, CancellationToken ct)
    {
        try
        {
            var hit = (await LibraryAsync("series", ct)).FirstOrDefault(s => s.TmdbId == tmdbId && s.TvdbId > 0);
            if (hit is not null) return (hit.TvdbId, null);
        }
        catch (UpstreamException)
        {
            // Fall through to TMDB.
        }
        if (_tmdbKey is null) return (null, "This series has no TVDB id, and finding one needs TMDB_API_KEY");
        var ids = await TmdbGetAsync($"/tv/{tmdbId}/external_ids", UpstreamJson.Default.TmdbExternalIds, ct);
        return ids.TvdbId is > 0 ? (ids.TvdbId, null) : (null, "TMDB knows no TVDB id for this series");
    }

    /// <summary>Finds a title for the detail page and recaps. Arguments are validated by the caller.</summary>
    private async Task<ServiceOutcome<Found>> FindAsync(string kind, int? tmdbId, int? tvdbId, CancellationToken ct)
    {
        if (kind == "movie")
        {
            var movie = await FindMovieAsync(tmdbId!.Value, ct);
            return movie is null ? ServiceOutcome<Found>.Fail(404, "Radarr can't find this movie") : ServiceOutcome<Found>.Ok(movie);
        }
        if (tvdbId is null)
        {
            var (resolved, why) = await ResolveTvdbAsync(tmdbId!.Value, ct);
            if (resolved is null) return ServiceOutcome<Found>.Fail(404, why ?? "Sonarr can't find this series");
            tvdbId = resolved;
        }
        var series = await FindSeriesAsync(tvdbId.Value, ct);
        return series is null ? ServiceOutcome<Found>.Fail(404, "Sonarr can't find this series") : ServiceOutcome<Found>.Ok(series);
    }

    // ---- Detail page ----

    public async Task<ServiceOutcome<DiscoverDetail>> DetailAsync(string kind, int? tmdbId, int? tvdbId, CancellationToken ct)
    {
        var find = await FindAsync(kind, tmdbId, tvdbId, ct);
        if (find.Value is not { } found) return ServiceOutcome<DiscoverDetail>.Fail(find.Status, find.Message);
        var media = found.Media;
        var item = kind == "movie" ? DiscoverMap.FromRadarr(media) : DiscoverMap.FromSonarr(media);
        if (item.TmdbId is null && tmdbId is not null) item = item with { TmdbId = tmdbId };
        if (kind == "series" && item.TvdbId is null && tvdbId is not null) item = item with { TvdbId = tvdbId };
        if (media.Id > 0 && !HasFiles(kind, media) && await TryQueueAsync(kind, ct) is { } queue)
            item = item with { Progress = ProgressMap.For(kind, media, queue, DateTimeOffset.UtcNow) };

        var arr = kind == "movie" ? DetailMap.FromRadarr(found.Node) : DetailMap.FromSonarr(found.Node);
        var (tmdb, yt) = await ExtrasAsync(kind, item, arr.Trailers.Count > 0, ct);
        var detail = DetailMap.Compose(item, arr, tmdb, yt, kind == "movie" ? null : DetailMap.LookupSeasonNumbers(found.Node));
        var providers = await ProvidersAsync(kind, item.TmdbId, ct);
        var ratings = item.TmdbId is { } id ? _ratings.Lookup([(kind, id)], urgent: true) : [];
        return ServiceOutcome<DiscoverDetail>.Ok(detail with
        {
            Providers = providers,
            StreamingOn = WatchProviders.StreamingOn(providers, _store.GetSettings().StreamingServices),
            LetterboxdRating = LetterboxdRatings.Average(ratings, kind, item.TmdbId),
        });
    }

    /// <summary>
    /// TMDB details (cast, videos, backdrop) and, when nobody knows a trailer, a yt-resolver search. Best effort; a
    /// complete answer is cached for ten minutes (the Arr state and progress are read fresh on every call).
    /// </summary>
    private async Task<(DetailParts? Tmdb, TrailerRef? Yt)> ExtrasAsync(string kind, DiscoverItem item, bool hasArrTrailer, CancellationToken ct)
    {
        var key = $"{kind}:{item.TmdbId ?? 0}:{item.TvdbId ?? 0}";
        lock (_lock)
            if (_extras.TryGetValue(key, out var hit) && DateTimeOffset.UtcNow - hit.At < DetailTtl) return (hit.Tmdb, hit.Yt);

        var complete = true;
        DetailParts? tmdb = null;
        if (_tmdbKey is not null && item.TmdbId is { } id)
        {
            try
            {
                var path = kind == "movie" ? $"/movie/{id}?append_to_response=credits,videos" : $"/tv/{id}?append_to_response=aggregate_credits,videos";
                if (await TmdbGetAsync(path, UpstreamJson.Default.JsonNode, ct) is JsonObject node) tmdb = DetailMap.FromTmdb(node, kind);
            }
            catch (UpstreamException)
            {
                complete = false;
            }
        }
        TrailerRef? yt = null;
        if (!hasArrTrailer && (tmdb?.Trailers.Count ?? 0) == 0 && _yt is not null)
        {
            try
            {
                yt = DetailMap.PickYtTrailer(await _yt.SearchAsync(DetailMap.TrailerQuery(item.Title, item.Year), 5, ct));
            }
            catch (UpstreamException)
            {
                complete = false;
            }
        }
        if (complete) lock (_lock) _extras[key] = (DateTimeOffset.UtcNow, tmdb, yt);
        return (tmdb, yt);
    }

    // ---- Recaps for a series that is not in the library ----

    public async Task<ServiceOutcome<List<RecapVideo>>> RecapsAsync(int? tmdbId, int? tvdbId, int? season, CancellationToken ct)
    {
        var yt = _yt ?? throw new UpstreamException("YT_RESOLVER_URL is not configured");
        var find = await FindAsync("series", tmdbId, tvdbId, ct);
        if (find.Value is not { } found) return ServiceOutcome<List<RecapVideo>>.Fail(find.Status, find.Message);
        var title = found.Media.Title?.Trim();
        if (string.IsNullOrEmpty(title)) return ServiceOutcome<List<RecapVideo>>.Fail(404, "This series has no title");
        var results = await yt.SearchAsync(YouTube.RecapQuery(title, season), 8, ct);
        return ServiceOutcome<List<RecapVideo>>.Ok(YouTube.PickRecaps(results));
    }

    // ---- Cancel ----

    /// <summary>
    /// Stops a title that was added but has no files yet: removes its downloads from the client (no blocklist) and the
    /// title from Radarr/Sonarr (no import exclusion, so it can be added again). Arguments are validated by the caller.
    /// </summary>
    public async Task<ServiceOutcome<CancelResponse>> CancelAsync(string kind, int? tmdbId, int? tvdbId, CancellationToken ct)
    {
        var arr = For(kind)!;
        ArrMedia? media = null;
        if (kind == "movie")
            media = (await arr.GetAsync($"/api/v3/movie?tmdbId={tmdbId}", UpstreamJson.Default.ListArrMedia, ct)).FirstOrDefault(m => m.TmdbId == tmdbId);
        else
        {
            if (tvdbId is null)
            {
                try
                {
                    tvdbId = (await ResolveTvdbAsync(tmdbId!.Value, ct)).TvdbId;
                }
                catch (UpstreamException)
                {
                    // Not resolvable: treated as not in Sonarr below.
                }
            }
            if (tvdbId is { } tvdb)
                media = (await arr.GetAsync($"/api/v3/series?tvdbId={tvdb}", UpstreamJson.Default.ListArrMedia, ct)).FirstOrDefault(s => s.TvdbId == tvdb);
        }

        if (media is null || media.Id <= 0)
            return ServiceOutcome<CancelResponse>.Fail(404, $"{await TitleForMissingAsync(kind, tmdbId, tvdbId, ct)} isn't in {arr.Service}");
        var title = string.IsNullOrWhiteSpace(media.Title) ? $"This {Noun(kind)}" : media.Title.Trim();
        if (HasFiles(kind, media))
            return ServiceOutcome<CancelResponse>.Fail(409, $"{title} already has files — delete it from the library instead");

        var queue = await QueueAsync(kind, true, ct);
        // Sonarr lists a season pack once per episode; removing one record removes the download.
        var records = queue.Where(r => (kind == "movie" ? r.MovieId : r.SeriesId) == media.Id)
            .DistinctBy(r => string.IsNullOrWhiteSpace(r.DownloadId) ? "#" + r.Id : r.DownloadId);
        foreach (var r in records)
            await arr.DeleteAsync($"/api/v3/queue/{r.Id}?removeFromClient=true&blocklist=false", ct);

        await arr.DeleteAsync(kind == "movie"
            ? $"/api/v3/movie/{media.Id}?deleteFiles=true&addImportExclusion=false"
            : $"/api/v3/series/{media.Id}?deleteFiles=true&addImportListExclusion=false", ct);
        InvalidateLibrary(kind);
        return ServiceOutcome<CancelResponse>.Ok(new CancelResponse(title, $"Cancelled {title}"));
    }

    /// <summary>The title for a "not in Radarr/Sonarr" message, from a lookup when one works; else "This movie/series".</summary>
    private async Task<string> TitleForMissingAsync(string kind, int? tmdbId, int? tvdbId, CancellationToken ct)
    {
        try
        {
            var node = kind == "movie" ? await MovieLookupAsync(tmdbId!.Value, ct) : tvdbId is { } t ? await SeriesLookupAsync(t, ct) : null;
            if (node is not null) return DiscoverMap.TitleOf(node);
        }
        catch (UpstreamException)
        {
            // Only for the message.
        }
        return $"This {Noun(kind)}";
    }
}
