using System.Text.Json;

namespace Terminal.Server;

public static class Ids
{
    /// <summary>Jellyfin-style id: 1-64 ASCII letters, digits or dashes.</summary>
    public static bool Valid(string? s) => s is { Length: >= 1 and <= 64 } && s.All(ch => char.IsAsciiLetterOrDigit(ch) || ch == '-');
}

public static class SettingsUpdate
{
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
