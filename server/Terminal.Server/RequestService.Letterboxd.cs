namespace Terminal.Server;

public sealed partial class RequestService
{
    /// <summary>
    /// The trending enrichment for titles known only by TMDB id (the Letterboxd watchlist): state from the Radarr/Sonarr
    /// library and download progress from the queue. Kind movie|series. An app that is missing or failing leaves its
    /// titles at state "none" without progress instead of failing the list.
    /// </summary>
    public async Task<List<DiscoverItem>> EnrichTmdbAsync(IReadOnlyList<(string Kind, TmdbItem Item)> titles, CancellationToken ct)
    {
        var libraries = new Dictionary<string, List<ArrMedia>>();
        foreach (var kind in titles.Select(t => t.Kind).Distinct())
        {
            libraries[kind] = [];
            if (For(kind) is null) continue;
            try { libraries[kind] = await LibraryAsync(kind, ct); }
            catch (UpstreamException) { /* state none for this app's titles */ }
        }
        var found = titles.Select(t =>
        {
            var library = libraries[t.Kind];
            var match = t.Item.Id > 0 ? library.FirstOrDefault(m => m.TmdbId == t.Item.Id) : null;
            return (t.Kind, match ?? new ArrMedia(), DiscoverMap.FromTmdb(t.Item, t.Kind, library));
        }).ToList();
        try
        {
            return await WithProgressAsync(found, ct);
        }
        catch (UpstreamException)
        {
            return found.Select(f => f.Item3).ToList();
        }
    }
}
