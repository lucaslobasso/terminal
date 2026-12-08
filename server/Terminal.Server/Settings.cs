using System.Text.Json;

namespace Terminal.Server;

public static class Ids
{
    /// <summary>Jellyfin-style id: 1-64 ASCII letters, digits or dashes.</summary>
    public static bool Valid(string? s) => s is { Length: >= 1 and <= 64 } && s.All(ch => char.IsAsciiLetterOrDigit(ch) || ch == '-');
}

public static class SettingsUpdate
{
    public const int MaxProviderId = 1_000_000;

    /// <summary>
    /// Applies a partial PUT /api/settings body to the current settings. Absent fields keep their value;
    /// "ownerUserId": null clears the owner. Returns the error text for a 400, or null.
    /// </summary>
    public static string? TryApply(TerminalSettings current, JsonElement body, out TerminalSettings result)
    {
        result = current;
        if (body.ValueKind != JsonValueKind.Object) return "body must be a JSON object";
        var s = current;
        foreach (var p in body.EnumerateObject())
        {
            var v = p.Value;
            switch (p.Name)
            {
                case "autoRemoveEnabled":
                    if (v.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) return "autoRemoveEnabled must be true or false";
                    s = s with { AutoRemoveEnabled = v.GetBoolean() };
                    break;
                case "autoRemoveDays":
                    if (v.ValueKind != JsonValueKind.Number || !v.TryGetInt32(out var d) || d is < 1 or > 365)
                        return "autoRemoveDays must be an integer between 1 and 365";
                    s = s with { AutoRemoveDays = d };
                    break;
                case "ownerUserId":
                    if (v.ValueKind == JsonValueKind.Null) { s = s with { OwnerUserId = null }; break; }
                    if (v.ValueKind != JsonValueKind.String || !Ids.Valid(v.GetString())) return "ownerUserId must be a Jellyfin user id or null";
                    s = s with { OwnerUserId = v.GetString() };
                    break;
                case "trailerQuality":
                    if (v.ValueKind != JsonValueKind.String || v.GetString() is not ("2160" or "1080" or "720" or "low")) return "trailerQuality must be \"2160\", \"1080\", \"720\" or \"low\"";
                    s = s with { TrailerQuality = v.GetString()! };
                    break;
                case "seriesMonitor":
                    if (v.ValueKind != JsonValueKind.String || v.GetString() is not ("all" or "first" or "latest")) return "seriesMonitor must be \"all\", \"first\" or \"latest\"";
                    s = s with { SeriesMonitor = v.GetString()! };
                    break;
                case "movieProfileId" or "seriesProfileId":
                {
                    int? id = null;
                    if (v.ValueKind != JsonValueKind.Null)
                    {
                        if (v.ValueKind != JsonValueKind.Number || !v.TryGetInt32(out var n) || n < 1) return $"{p.Name} must be a positive integer or null";
                        id = n;
                    }
                    s = p.Name == "movieProfileId" ? s with { MovieProfileId = id } : s with { SeriesProfileId = id };
                    break;
                }
                case "movieRootFolder" or "seriesRootFolder":
                {
                    string? path = null;
                    if (v.ValueKind != JsonValueKind.Null)
                    {
                        if (v.ValueKind != JsonValueKind.String || !ValidRootFolder(v.GetString())) return $"{p.Name} must be a folder path (1-300 characters) or null";
                        path = v.GetString()!.Trim();
                    }
                    s = p.Name == "movieRootFolder" ? s with { MovieRootFolder = path } : s with { SeriesRootFolder = path };
                    break;
                }
                case "streamingServices":
                {
                    if (v.ValueKind == JsonValueKind.Null) { s = s with { StreamingServices = [] }; break; }
                    const string why = "streamingServices must be a list of up to 50 TMDB provider ids (positive integers)";
                    if (v.ValueKind != JsonValueKind.Array) return why;
                    var ids = new List<int>();
                    foreach (var x in v.EnumerateArray())
                    {
                        if (x.ValueKind != JsonValueKind.Number || !x.TryGetInt32(out var id) || id is < 1 or > MaxProviderId) return why;
                        if (!ids.Contains(id)) ids.Add(id);
                    }
                    if (ids.Count > TerminalSettings.MaxStreamingServices) return why;
                    s = s with { StreamingServices = ids.Count == 0 ? Array.Empty<int>() : ids };
                    break;
                }
                default:
                    return $"unknown setting '{p.Name}'";
            }
        }
        result = s;
        return null;
    }

    /// <summary>A Radarr/Sonarr root folder path: 1-300 characters after trimming, no control characters.</summary>
    public static bool ValidRootFolder(string? s) =>
        s?.Trim() is { Length: >= 1 and <= 300 } t && !t.Any(char.IsControl);
}

public static class RequestParse
{
    public const int MaxPicked = 200;
    public const int MaxSeason = 1000;

    /// <summary>
    /// Validates the season choice of POST /api/request. Monitor is for series only (all|first|latest|pick); pick needs
    /// 1-200 seasons, each 1-1000 (deduplicated, sorted); seasons are rejected unless monitor is pick. A null monitor
    /// means "use the saved setting". Error is the 400 text, or null.
    /// </summary>
    public static (string? Error, string? Mode, List<int>? Picked) Seasons(string? kind, string? monitor, List<int>? seasons)
    {
        if (monitor is null) return seasons is null ? (null, null, null) : ("seasons needs monitor \"pick\"", null, null);
        if (kind != "series") return ("monitor is only for series", null, null);
        if (monitor is not ("all" or "first" or "latest" or "pick")) return ("monitor must be all, first, latest or pick", null, null);
        if (monitor != "pick") return seasons is null ? (null, monitor, null) : ("seasons needs monitor \"pick\"", null, null);
        if (seasons is null || seasons.Count is < 1 or > MaxPicked) return ($"pick needs 1-{MaxPicked} seasons", null, null);
        if (seasons.Any(n => n is < 1 or > MaxSeason)) return ($"seasons must be between 1 and {MaxSeason}", null, null);
        return (null, "pick", seasons.Distinct().Order().ToList());
    }
}
