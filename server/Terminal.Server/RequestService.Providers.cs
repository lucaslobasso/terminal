using System.Text.Json.Nodes;

namespace Terminal.Server;

/// <summary>
/// Where a title streams in Argentina (TMDB watch/providers, data from JustWatch), the household's services among them
/// (streamingOn), Letterboxd averages from the rating cache, and the per-title endpoints. Best effort: never a guess.
/// </summary>
public sealed partial class RequestService
{
    /// <summary>Provider answers live 24 h, in memory and in title_providers (so restarts and the Radarr feed don't re-ask TMDB).</summary>
    public static readonly TimeSpan ProvidersTtl = TimeSpan.FromHours(24);
    /// <summary>TMDB facts (vote, original language) live 7 days, in memory and in title_tmdb.</summary>
    public static readonly TimeSpan VoteTtl = TimeSpan.FromDays(7);
    private static readonly TimeSpan CatalogueTtl = TimeSpan.FromHours(24);
    private const int ProviderConcurrency = 6;

    private readonly Dictionary<string, (DateTimeOffset At, List<WatchProvider>? Providers)> _providers = [];
    private readonly Dictionary<string, (DateTimeOffset At, double? Vote, string? Language)> _votes = [];
    private (DateTimeOffset At, List<StreamingService> Services)? _catalogue;
    private readonly HashSet<string> _warming = [];
    private readonly HashSet<string> _warmingFacts = [];
    private readonly SemaphoreSlim _warmGate = new(ProviderConcurrency);

    private static string ProviderKey(string kind, int tmdbId) => $"{kind}:{tmdbId}";

    /// <summary>The cached answer (memory, then SQLite), without asking TMDB: Known false when there is none.</summary>
    private (bool Known, List<WatchProvider>? Providers) CachedProviders(string kind, int tmdbId)
    {
        var key = ProviderKey(kind, tmdbId);
        var now = DateTimeOffset.UtcNow;
        lock (_lock)
            if (_providers.TryGetValue(key, out var hit) && now - hit.At < ProvidersTtl) return (true, hit.Providers);
        var (known, providers, at) = _store.GetTitleProviders(kind, tmdbId, now - ProvidersTtl);
        if (!known) return (false, null);
        lock (_lock) _providers[key] = (at, providers);
        return (true, providers);
    }

    /// <summary>
    /// The services a title is on in Argentina, or null when TMDB has no key, no id, no Argentine entry, or fails.
    /// Answers (including "nothing") are cached for a day; failures are not.
    /// </summary>
    private async Task<List<WatchProvider>?> ProvidersAsync(string kind, int? tmdbId, CancellationToken ct)
    {
        if (_tmdbKey is null || tmdbId is not > 0) return null;
        var (known, cached) = CachedProviders(kind, tmdbId.Value);
        if (known) return cached;
        try
        {
            var path = $"/{(kind == "movie" ? "movie" : "tv")}/{tmdbId}/watch/providers";
            var node = await TmdbGetAsync(path, UpstreamJson.Default.JsonNode, ct);
            var providers = WatchProviders.Parse(node as JsonObject);
            var now = DateTimeOffset.UtcNow;
            lock (_lock) _providers[ProviderKey(kind, tmdbId.Value)] = (now, providers);
            _store.SetTitleProviders(kind, tmdbId.Value, providers, now);
            return providers;
        }
        catch (UpstreamException)
        {
            return null;
        }
    }

    /// <summary>Adds providers to row items, a few TMDB calls at a time. A failing lookup leaves that item without them.</summary>
    private async Task<List<DiscoverItem>> WithProvidersAsync(List<DiscoverItem> items, CancellationToken ct)
    {
        if (_tmdbKey is null) return items;
        using var gate = new SemaphoreSlim(ProviderConcurrency);
        var tasks = items.Select(async item =>
        {
            await gate.WaitAsync(ct);
            try
            {
                return item with { Providers = await ProvidersAsync(item.Kind, item.TmdbId, ct) };
            }
            finally
            {
                gate.Release();
            }
        }).ToList();
        return (await Task.WhenAll(tasks)).ToList();
    }

    /// <summary>
    /// Fetches the providers of titles not cached yet in the background (six at a time, each title once), so a later
    /// cache-only answer has them. Not tied to a request.
    /// </summary>
    private void WarmProviders(IEnumerable<(string Kind, int TmdbId)> titles)
    {
        if (_tmdbKey is null) return;
        var todo = new List<(string, int)>();
        lock (_lock)
            foreach (var t in titles)
                if (t.TmdbId > 0 && _warming.Add(ProviderKey(t.Kind, t.TmdbId))) todo.Add(t);
        foreach (var (kind, id) in todo)
        {
            _ = Task.Run(async () =>
            {
                await _warmGate.WaitAsync();
                try
                {
                    await ProvidersAsync(kind, id, CancellationToken.None);
                }
                catch (Exception)
                {
                    // best effort
                }
                finally
                {
                    _warmGate.Release();
                    lock (_lock) _warming.Remove(ProviderKey(kind, id));
                }
            });
        }
    }

    /// <summary>
    /// streamingOn of each title (same order): names of the household's services among its providers. Known = providers
    /// already at hand (trending). Otherwise the cache; titles not cached are fetched now (fetch) or in the background.
    /// All empty while no services are picked.
    /// </summary>
    private async Task<List<IReadOnlyList<string>>> StreamingOnAsync(IReadOnlyList<(string Kind, int? TmdbId, List<WatchProvider>? Known)> titles,
        IReadOnlyCollection<int> services, bool fetch, CancellationToken ct)
    {
        var result = titles.Select(_ => (IReadOnlyList<string>)[]).ToList();
        if (services.Count == 0) return result;
        var missing = new List<(int Index, string Kind, int TmdbId)>();
        for (var i = 0; i < titles.Count; i++)
        {
            var (kind, id, known) = titles[i];
            if (known is not null) { result[i] = WatchProviders.StreamingOn(known, services); continue; }
            if (id is not > 0) continue;
            var (cached, providers) = CachedProviders(kind, id.Value);
            if (cached) result[i] = WatchProviders.StreamingOn(providers, services);
            else missing.Add((i, kind, id.Value));
        }
        if (missing.Count == 0) return result;
        if (!fetch)
        {
            WarmProviders(missing.Select(m => (m.Kind, m.TmdbId)));
            return result;
        }
        using var gate = new SemaphoreSlim(ProviderConcurrency);
        await Task.WhenAll(missing.Select(async m =>
        {
            await gate.WaitAsync(ct);
            try
            {
                result[m.Index] = WatchProviders.StreamingOn(await ProvidersAsync(m.Kind, m.TmdbId, ct), services);
            }
            finally
            {
                gate.Release();
            }
        }));
        return result;
    }

    /// <summary>
    /// Sets streamingOn and the cached Letterboxd average on list items (titles without a rating are queued for the
    /// resolver). Providers already on an item are used as they are; the others come from the cache, fetched now when
    /// fetchProviders. Items keep their own Providers field (lists that never sent providers still don't).
    /// </summary>
    private async Task<List<DiscoverItem>> EnrichAsync(List<DiscoverItem> items, bool fetchProviders, CancellationToken ct)
    {
        if (items.Count == 0) return items;
        var services = _store.GetSettings().StreamingServices;
        var ratings = _ratings.Lookup(items.Where(i => i.TmdbId is > 0).Select(i => (i.Kind, i.TmdbId!.Value)));
        var on = await StreamingOnAsync(items.Select(i => (i.Kind, i.TmdbId, i.Providers)).ToList(), services, fetchProviders, ct);
        var tmdb = TmdbRatingsCached(items.Select(i => (i.Kind, i.TmdbId ?? 0)).ToList(), warm: false);
        return items.Select((item, n) => item with
        {
            StreamingOn = on[n], LetterboxdRating = LetterboxdRatings.Average(ratings, item.Kind, item.TmdbId), TmdbRating = item.TmdbRating ?? tmdb[n],
        }).ToList();
    }

    /// <summary>streamingOn for titles known by TMDB id (the watchlist): cache only, misses fetched in the background.</summary>
    public async Task<List<IReadOnlyList<string>>> StreamingOnCachedAsync(IReadOnlyList<(string Kind, int TmdbId)> titles, CancellationToken ct) =>
        await StreamingOnAsync(titles.Select(t => (t.Kind, (int?)t.TmdbId, (List<WatchProvider>?)null)).ToList(),
            _store.GetSettings().StreamingServices, fetch: false, ct);

    // ---- POST /api/titles/lookup and GET /api/titles/{kind}/{tmdbId} ----

    /// <summary>Cache-first ratings and streamingOn for library titles; whatever is unknown is queued / fetched in the background.</summary>
    public async Task<List<TitleLookupItem>> LookupTitlesAsync(IReadOnlyList<(string Kind, int TmdbId)> titles, CancellationToken ct)
    {
        var ratings = _ratings.Lookup(titles);
        var on = await StreamingOnCachedAsync(titles, ct);
        var tmdb = TmdbRatingsCached(titles, warm: true);
        return titles.Select((t, i) => new TitleLookupItem(t.Kind, t.TmdbId, LetterboxdRatings.Average(ratings, t.Kind, t.TmdbId), on[i], tmdb[i])).ToList();
    }

    /// <summary>A library title's detail extras: providers and TMDB vote (fetched, cached), Letterboxd from the cache (queued first when unknown).</summary>
    public async Task<TitleInfo> TitleInfoAsync(string kind, int tmdbId, CancellationToken ct)
    {
        var providers = ProvidersAsync(kind, tmdbId, ct);
        var facts = TmdbFactsAsync(kind, tmdbId, ct);
        var ratings = _ratings.Lookup([(kind, tmdbId)], urgent: true);
        var row = ratings.GetValueOrDefault((kind, tmdbId));
        var list = await providers;
        var (vote, language) = await facts;
        return new TitleInfo(list, vote, row is { Missing: false } ? row.AvgRating : null,
            row is { Missing: false, Slug: { } slug } ? LetterboxdLinks.Film(slug) : null,
            WatchProviders.StreamingOn(list, _store.GetSettings().StreamingServices), language);
    }

    /// <summary>The cached TMDB facts (memory, then SQLite) without asking TMDB: Known false when there are none (fresh).</summary>
    private (bool Known, double? Vote, string? Language) CachedFacts(string kind, int tmdbId)
    {
        var key = ProviderKey(kind, tmdbId);
        var now = DateTimeOffset.UtcNow;
        lock (_lock)
            if (_votes.TryGetValue(key, out var hit) && now - hit.At < VoteTtl) return (true, hit.Vote, hit.Language);
        var (known, vote, language, at) = _store.GetTitleTmdb(kind, tmdbId, now - VoteTtl);
        if (!known) return (false, null, null);
        lock (_lock) _votes[key] = (at, vote, language);
        return (true, vote, language);
    }

    /// <summary>
    /// TMDB rating of each title (same order), cache only; with warm the unknown ones are fetched in the background
    /// (six at a time, each once) so a later call has them.
    /// </summary>
    public List<double?> TmdbRatingsCached(IReadOnlyList<(string Kind, int TmdbId)> titles, bool warm)
    {
        var result = new List<double?>(titles.Count);
        var unknown = new List<(string, int)>();
        foreach (var (kind, id) in titles)
        {
            var (known, vote, _) = id > 0 ? CachedFacts(kind, id) : (true, null, null);
            result.Add(vote);
            if (!known) unknown.Add((kind, id));
        }
        if (warm) WarmFacts(unknown);
        return result;
    }

    private void WarmFacts(IEnumerable<(string Kind, int TmdbId)> titles)
    {
        if (_tmdbKey is null) return;
        var todo = new List<(string, int)>();
        lock (_lock)
            foreach (var t in titles)
                if (t.TmdbId > 0 && _warmingFacts.Add(ProviderKey(t.Kind, t.TmdbId))) todo.Add(t);
        foreach (var (kind, id) in todo)
        {
            _ = Task.Run(async () =>
            {
                await _warmGate.WaitAsync();
                try
                {
                    await TmdbFactsAsync(kind, id, CancellationToken.None);
                }
                catch (Exception)
                {
                    // best effort
                }
                finally
                {
                    _warmGate.Release();
                    lock (_lock) _warmingFacts.Remove(ProviderKey(kind, id));
                }
            });
        }
    }

    /// <summary>
    /// TMDB /movie/{id} or /tv/{id}: vote_average (0-10, one decimal) and original_language (lowercase ISO 639-1),
    /// cached 7 days (memory and title_tmdb); nulls without a key, when unknown, or on failure (not cached).
    /// </summary>
    private async Task<(double? Vote, string? Language)> TmdbFactsAsync(string kind, int tmdbId, CancellationToken ct)
    {
        var key = ProviderKey(kind, tmdbId);
        if (CachedFacts(kind, tmdbId) is { Known: true } cached) return (cached.Vote, cached.Language);
        if (_tmdbKey is null) return (null, null);
        try
        {
            var node = await TmdbGetAsync($"/{(kind == "movie" ? "movie" : "tv")}/{tmdbId}", UpstreamJson.Default.JsonNode, ct);
            var vote = DetailMap.Rating(DetailMap.Dbl(node?["vote_average"]));
            var language = DiscoverMap.Str(node?["original_language"])?.Trim().ToLowerInvariant() is { Length: >= 2 and <= 3 } l
                           && l.All(char.IsAsciiLetterLower) ? l : null;
            var now = DateTimeOffset.UtcNow;
            lock (_lock) _votes[key] = (now, vote, language);
            _store.SetTitleTmdb(kind, tmdbId, vote, language, now);
            return (vote, language);
        }
        catch (UpstreamException)
        {
            return (null, null);
        }
    }

    // ---- GET /api/streaming/services ----

    /// <summary>
    /// TMDB's Argentine provider catalogue (movie and tv lists merged by id, by display priority), cached a day. One list
    /// failing gives the other (not cached); both failing throws.
    /// </summary>
    /// <exception cref="UpstreamException">TMDB failed for both lists, or no key.</exception>
    public async Task<List<StreamingService>> StreamingServicesAsync(CancellationToken ct)
    {
        lock (_lock)
            if (_catalogue is { } hit && DateTimeOffset.UtcNow - hit.At < CatalogueTtl) return hit.Services;
        JsonObject? movie = null, tv = null;
        UpstreamException? failure = null;
        foreach (var kind in new[] { "movie", "tv" })
        {
            try
            {
                var node = await TmdbGetAsync($"/watch/providers/{kind}?watch_region={WatchProviders.Region}", UpstreamJson.Default.JsonNode, ct) as JsonObject;
                if (kind == "movie") movie = node; else tv = node;
            }
            catch (UpstreamException e)
            {
                failure ??= e;
            }
        }
        if (movie is null && tv is null) throw failure ?? new UpstreamException("TMDB returned no provider list");
        var services = WatchProviders.Catalogue(movie, tv);
        if (failure is null) lock (_lock) _catalogue = (DateTimeOffset.UtcNow, services);
        return services;
    }

    // ---- The Letterboxd -> Radarr feed ----

    /// <summary>
    /// Of these movies, the ones on one of the household's services, by the provider cache only. Movies with no cached
    /// answer are fetched in the background and stay out of the set (so in the feed) until known. Empty when no services are picked.
    /// </summary>
    public HashSet<int> StreamingMovies(IEnumerable<int> tmdbIds)
    {
        var services = _store.GetSettings().StreamingServices;
        var on = new HashSet<int>();
        if (services.Count == 0) return on;
        var unknown = new List<(string, int)>();
        foreach (var id in tmdbIds.Distinct())
        {
            var (known, providers) = CachedProviders("movie", id);
            if (!known) unknown.Add(("movie", id));
            else if (WatchProviders.StreamingOn(providers, services).Count > 0) on.Add(id);
        }
        WarmProviders(unknown);
        return on;
    }
}
