namespace Terminal.Server;

/// <summary>Where a title streams in Argentina (TMDB watch/providers, data from JustWatch). Best effort: never a guess.</summary>
public sealed partial class RequestService
{
    private static readonly TimeSpan ProvidersTtl = TimeSpan.FromHours(12);
    private const int ProviderConcurrency = 6;

    private readonly Dictionary<string, (DateTimeOffset At, List<WatchProvider>? Providers)> _providers = [];

    /// <summary>
    /// The services a title is on in Argentina, or null when TMDB has no key, no id, no Argentine entry, or fails.
    /// Answers (including "nothing") are cached for twelve hours; failures are not.
    /// </summary>
    private async Task<List<WatchProvider>?> ProvidersAsync(string kind, int? tmdbId, CancellationToken ct)
    {
        if (_tmdbKey is null || tmdbId is not > 0) return null;
        var key = $"{kind}:{tmdbId}";
        lock (_lock)
            if (_providers.TryGetValue(key, out var hit) && DateTimeOffset.UtcNow - hit.At < ProvidersTtl) return hit.Providers;
        try
        {
            var path = $"/{(kind == "movie" ? "movie" : "tv")}/{tmdbId}/watch/providers";
            var node = await TmdbGetAsync(path, UpstreamJson.Default.JsonNode, ct);
            var providers = WatchProviders.Parse(node as System.Text.Json.Nodes.JsonObject);
            lock (_lock) _providers[key] = (DateTimeOffset.UtcNow, providers);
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
}
