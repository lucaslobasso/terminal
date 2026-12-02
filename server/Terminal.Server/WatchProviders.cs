using System.Text.Json.Nodes;

namespace Terminal.Server;

/// <summary>Pure parsing of TMDB's /watch/providers answer for one region.</summary>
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
                var name = (p.Node["provider_name"] as JsonValue)?.TryGetValue<string>(out var n) == true ? n?.Trim() : null;
                if (string.IsNullOrEmpty(name) || found.Any(f => f.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) continue;
                var logo = (p.Node["logo_path"] as JsonValue)?.TryGetValue<string>(out var l) == true ? DiscoverMap.TmdbImage(l, "w92") : null;
                found.Add(new WatchProvider(name, logo, kind));
            }
        }
        return found.Count == 0 ? null : found.Take(Max).ToList();
    }
}
