namespace Terminal.Server;

/// <summary>
/// "Because you watched" rows (GET /api/discover/because): seeds from the caller's Jellyfin history (with the caller's
/// own token), Continue Watching and "watched" marks, TMDB recommendations per seed, filtered against the Radarr/Sonarr
/// and Jellyfin libraries and the user's dismissals. Pure logic in <see cref="RecommendMap"/>.
/// </summary>
public sealed partial class RequestService
{
    private static readonly TimeSpan SeedTtl = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan FindTtl = TimeSpan.FromDays(7);
    private static readonly TimeSpan RecsTtl = TimeSpan.FromHours(24);
    private static readonly TimeSpan JfLibraryTtl = TimeSpan.FromMinutes(10);
    private const int MaxCacheEntries = 2000;

    private const string PlayedQuery =
        "recursive=true&includeItemTypes=Episode,Movie&isPlayed=true&sortBy=DatePlayed&sortOrder=Descending&limit=60&fields=ProviderIds&enableImages=false";
    private const string FavoritesQuery =
        "recursive=true&isFavorite=true&includeItemTypes=Series,Movie&sortBy=DatePlayed&sortOrder=Descending&limit=50&fields=ProviderIds&enableImages=false";
    private const string LibraryIdsQuery =
        "recursive=true&includeItemTypes=Movie,Series&fields=ProviderIds&enableUserData=false&enableImages=false";

    private sealed class SeedEntry(DateTimeOffset at, List<RecSeed> history)
    {
        public DateTimeOffset At { get; } = at;
        public List<RecSeed> History { get; } = history;
        public List<RecSeed>? Favorites { get; set; }
    }

    private readonly JellyfinApi _jf;
    private readonly Dictionary<string, SeedEntry> _seeds = [];
    private readonly Dictionary<string, (DateTimeOffset At, int? TmdbId)> _finds = [];
    private readonly Dictionary<string, (DateTimeOffset At, List<TmdbItem> Items)> _recs = [];
    private readonly Dictionary<string, (DateTimeOffset At, HashSet<(string Kind, int TmdbId)> Ids)> _jfLibrary = [];

    /// <summary>
    /// Drops the user's cached seeds and Jellyfin library ids, so the next rows reflect new plays at once.
    /// Call it from InvalidateUser (dismissal changes, playback reports).
    /// </summary>
    public void InvalidateRecommendations(string userId)
    {
        lock (_lock)
        {
            _seeds.Remove(userId);
            _jfLibrary.Remove(userId);
        }
    }

    private static void Put<T>(Dictionary<string, T> cache, string key, T value)
    {
        if (cache.Count >= MaxCacheEntries) cache.Clear();
        cache[key] = value;
    }

    /// <summary>
    /// Up to three rows for the user. <paramref name="dismissed"/> is the user's dismissal list (filtering and "watched"
    /// seeds). Throws <see cref="UpstreamException"/> when Jellyfin is unreachable and there are no "watched" marks either,
    /// or when Radarr/Sonarr cannot list their library.
    /// </summary>
    public async Task<List<RecommendRow>> BecauseAsync(string userId, string token, IReadOnlyList<DismissedEntry> dismissed, CancellationToken ct)
    {
        var marks = RecommendMap.SeedsFromWatchedMarks(dismissed);
        List<RecSeed> seeds;
        try
        {
            var entry = await SeedEntryAsync(userId, token, ct);
            List<RecSeed>? favorites = null;
            if (entry.History.Count == 0 && marks.Count == 0) favorites = await FavoritesAsync(entry, userId, token, ct);
            seeds = RecommendMap.MergeSeeds(entry.History, marks, favorites);
        }
        catch (UpstreamException) when (marks.Count > 0)
        {
            seeds = RecommendMap.MergeSeeds([], marks, null);
        }

        // Only kinds that can be added (the row would offer titles nobody can request otherwise).
        seeds = seeds.Where(s => s.Kind == "movie" ? HasRadarr : HasSonarr).ToList();
        if (seeds.Count == 0) return [];

        // Resolve TMDB ids (one failing seed is skipped), then one candidate per TMDB id.
        var resolved = new List<RecSeed>();
        foreach (var s in RecommendMap.PickSeeds(seeds))
        {
            int? id;
            try
            {
                id = s.Tmdb ?? await FindTmdbAsync(s, ct);
            }
            catch (UpstreamException)
            {
                continue;
            }
            if (id is { } tmdb && !resolved.Any(r => r.Kind == s.Kind && r.Tmdb == tmdb)) resolved.Add(s with { Tmdb = tmdb });
        }
        if (resolved.Count == 0) return [];

        var exclude = new HashSet<(string Kind, int TmdbId)>();
        var libraries = new Dictionary<string, List<ArrMedia>>();
        foreach (var kind in resolved.Select(s => s.Kind).Distinct())
        {
            var lib = await LibraryAsync(kind, ct);
            libraries[kind] = lib;
            foreach (var m in lib.Where(m => m.TmdbId > 0)) exclude.Add((kind, m.TmdbId));
        }
        exclude.UnionWith(await JellyfinLibraryIdsAsync(userId, token, ct));
        foreach (var d in dismissed.Where(d => d.TmdbId > 0)) exclude.Add((d.Kind == "movie" ? "movie" : "series", d.TmdbId));
        foreach (var s in seeds.Where(s => s.Tmdb is not null)) exclude.Add((s.Kind, s.Tmdb!.Value));
        foreach (var s in resolved) exclude.Add((s.Kind, s.Tmdb!.Value));

        var seen = new HashSet<(string Kind, int TmdbId)>();
        return await RecommendMap.BuildRowsAsync(resolved, async seed =>
        {
            try
            {
                var recs = await RecsAsync(seed.Kind, seed.Tmdb!.Value, ct);
                var row = RecommendMap.Filter(recs, seed.Kind, exclude, seen, libraries[seed.Kind]);
                // Same Argentine streaming providers as the trending rows (cached, null when unknown).
                return row is null ? null : await WithProvidersAsync(row, ct);
            }
            catch (UpstreamException)
            {
                return null;
            }
        });
    }

    // ---- Seeds (Jellyfin, per user, 15 minutes) ----

    private async Task<SeedEntry> SeedEntryAsync(string userId, string token, CancellationToken ct)
    {
        lock (_lock)
            if (_seeds.TryGetValue(userId, out var hit) && DateTimeOffset.UtcNow - hit.At < SeedTtl) return hit;

        var user = "&userId=" + Uri.EscapeDataString(userId);
        var playedTask = _jf.QueryItemsAsync(PlayedQuery + user, token, ct);
        var resumeTask = _jf.GetResumeAsync(userId, token, ct);
        var played = await playedTask;
        var resume = await resumeTask;

        // Provider ids of the series behind episodes, and of resume movies (the resume call does not ask for them).
        var need = played.Concat(resume)
            .Select(i => i.Type == "Episode" ? i.SeriesId : i.Type == "Movie" && i.ProviderIds is not { Count: > 0 } ? i.Id : null)
            .Where(id => !string.IsNullOrEmpty(id)).Select(id => id!).Distinct().ToList();
        var byId = new Dictionary<string, JfItem>();
        foreach (var chunk in need.Chunk(50))
        {
            var ids = string.Join(',', chunk.Select(Uri.EscapeDataString));
            foreach (var i in await _jf.QueryItemsAsync($"ids={ids}&fields=ProviderIds&enableImages=false" + user, token, ct))
                byId[i.Id] = i;
        }

        var entry = new SeedEntry(DateTimeOffset.UtcNow, RecommendMap.SeedsFromJellyfin(played, resume, byId));
        lock (_lock) Put(_seeds, userId, entry);
        return entry;
    }

    private async Task<List<RecSeed>> FavoritesAsync(SeedEntry entry, string userId, string token, CancellationToken ct)
    {
        lock (_lock)
            if (entry.Favorites is { } cached) return cached;
        var items = await _jf.QueryItemsAsync(FavoritesQuery + "&userId=" + Uri.EscapeDataString(userId), token, ct);
        var favorites = RecommendMap.SeedsFromFavorites(items);
        lock (_lock) entry.Favorites = favorites;
        return favorites;
    }

    /// <summary>(kind, TMDB id) of everything in the user's Jellyfin libraries; empty when Jellyfin cannot be read (best effort).</summary>
    private async Task<HashSet<(string Kind, int TmdbId)>> JellyfinLibraryIdsAsync(string userId, string token, CancellationToken ct)
    {
        lock (_lock)
            if (_jfLibrary.TryGetValue(userId, out var hit) && DateTimeOffset.UtcNow - hit.At < JfLibraryTtl) return hit.Ids;
        try
        {
            var items = await _jf.QueryItemsAsync(LibraryIdsQuery + "&userId=" + Uri.EscapeDataString(userId), token, ct);
            var ids = RecommendMap.JellyfinLibraryIds(items);
            lock (_lock) Put(_jfLibrary, userId, (DateTimeOffset.UtcNow, ids));
            return ids;
        }
        catch (UpstreamException)
        {
            return [];
        }
    }

    // ---- TMDB ----

    /// <summary>The TMDB id of a seed known only by TVDB or IMDb id, through /find (cached 7 days, misses too).</summary>
    private async Task<int?> FindTmdbAsync(RecSeed seed, CancellationToken ct)
    {
        var (source, external) = seed.Tvdb is { } tvdb ? ("tvdb_id", tvdb.ToString(System.Globalization.CultureInfo.InvariantCulture))
            : seed.Imdb is { } imdb ? ("imdb_id", imdb) : (null, null);
        if (source is null) return null;
        var key = $"{seed.Kind}:{source}:{external}";
        lock (_lock)
            if (_finds.TryGetValue(key, out var hit) && DateTimeOffset.UtcNow - hit.At < FindTtl) return hit.TmdbId;
        var found = await TmdbGetAsync($"/find/{Uri.EscapeDataString(external!)}?external_source={source}", UpstreamJson.Default.TmdbFind, ct);
        var list = seed.Kind == "movie" ? found.MovieResults : found.TvResults;
        int? id = list.FirstOrDefault(r => r.Id > 0)?.Id;
        lock (_lock) Put(_finds, key, (DateTimeOffset.UtcNow, id));
        return id;
    }

    /// <summary>TMDB recommendations for a title, else its similar titles when there are none (cached 24 hours).</summary>
    private async Task<List<TmdbItem>> RecsAsync(string kind, int tmdbId, CancellationToken ct)
    {
        var key = $"{kind}:{tmdbId}";
        lock (_lock)
            if (_recs.TryGetValue(key, out var hit) && DateTimeOffset.UtcNow - hit.At < RecsTtl) return hit.Items;
        var path = (kind == "movie" ? "/movie/" : "/tv/") + tmdbId;
        var items = (await TmdbGetAsync(path + "/recommendations?page=1", UpstreamJson.Default.TmdbPage, ct)).Results;
        if (items.Count == 0) items = (await TmdbGetAsync(path + "/similar?page=1", UpstreamJson.Default.TmdbPage, ct)).Results;
        lock (_lock) Put(_recs, key, (DateTimeOffset.UtcNow, items));
        return items;
    }
}
