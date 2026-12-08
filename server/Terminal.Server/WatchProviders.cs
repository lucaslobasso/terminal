using System.Text.Json.Nodes;

namespace Terminal.Server;

/// <summary>Pure parsing of TMDB's /watch/providers answers for one region, and the household's services.</summary>
public static class WatchProviders
{
    public const string Region = "AR";
    public const int Max = 12;

    /// <summary>
    /// Subscription (flatrate), free and ad-supported services of the region, in that order then by display priority,
    /// each name once. Rent and buy are ignored. Null when there is nothing to show.
    /// </summary>
    public static List<WatchProvider>? Parse(JsonObject? response, string region = Region)
    {
        if (response?["results"] is not JsonObject results || results[region] is not JsonObject entry) return null;
        var found = new List<WatchProvider>();
        foreach (var (field, kind) in new[] { ("flatrate", "stream"), ("free", "free"), ("ads", "ads") })
        {
            if (entry[field] is not JsonArray list) continue;
            foreach (var p in list.OfType<JsonObject>()
                         .Select(o => (Node: o, Priority: DiscoverMap.Int(o["display_priority"]) ?? int.MaxValue))
                         .OrderBy(x => x.Priority))
            {
                var name = Name(p.Node);
                if (string.IsNullOrEmpty(name) || found.Any(f => f.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) continue;
                found.Add(new WatchProvider(DiscoverMap.Int(p.Node["provider_id"]) is > 0 and var id ? id : 0, name, Logo(p.Node), kind));
            }
        }
        return found.Count == 0 ? null : found.Take(Max).ToList();
    }

    /// <summary>
    /// The region's provider catalogue from TMDB /watch/providers/movie and /watch/providers/tv (either may be null):
    /// merged by provider id, ordered by the region's display priority (then the global one, then name).
    /// </summary>
    public static List<StreamingService> Catalogue(JsonObject? movie, JsonObject? tv, string region = Region)
    {
        var byId = new Dictionary<int, (StreamingService Service, int Priority)>();
        foreach (var response in new[] { movie, tv })
        {
            if (response?["results"] is not JsonArray list) continue;
            foreach (var o in list.OfType<JsonObject>())
            {
                if (DiscoverMap.Int(o["provider_id"]) is not (> 0 and var id) || Name(o) is not { Length: > 0 } name) continue;
                var priority = DiscoverMap.Int((o["display_priorities"] as JsonObject)?[region]) ?? DiscoverMap.Int(o["display_priority"]) ?? int.MaxValue;
                if (byId.TryGetValue(id, out var had) && had.Priority <= priority) continue;
                byId[id] = (new StreamingService(id, name, Logo(o) ?? (had.Service?.LogoUrl)), priority);
            }
        }
        return byId.Values.OrderBy(x => x.Priority).ThenBy(x => x.Service.Name, StringComparer.OrdinalIgnoreCase).Select(x => x.Service).ToList();
    }

    /// <summary>
    /// Names of the household's services (provider ids) among a title's providers: subscription and free kinds only
    /// (ad-supported tiers are not counted as "on our services"). Empty when either side is empty.
    /// </summary>
    public static IReadOnlyList<string> StreamingOn(IEnumerable<WatchProvider>? providers, IReadOnlyCollection<int> services)
    {
        if (providers is null || services.Count == 0) return [];
        var names = providers.Where(p => p.Id > 0 && (p.Kind is "stream" or "free") && services.Contains(p.Id))
            .Select(p => p.Name).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return names.Count == 0 ? Array.Empty<string>() : names;
    }

    private static string? Name(JsonObject o) =>
        (o["provider_name"] as JsonValue)?.TryGetValue<string>(out var n) == true ? n?.Trim() : null;

    private static string? Logo(JsonObject o) =>
        (o["logo_path"] as JsonValue)?.TryGetValue<string>(out var l) == true ? DiscoverMap.TmdbImage(l, "w92") : null;
}
