namespace Terminal.Server;

/// <summary>YouTube id parsing and recap picking. Pure.</summary>
public static class YouTube
{
    public const int RecapMinSec = 60;
    public const int RecapMaxSec = 900;

    /// <summary>A YouTube video id: exactly 11 of [A-Za-z0-9_-].</summary>
    public static bool IsValidId(string? s) => s is { Length: 11 } && s.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '-' or '_');

    /// <summary>
    /// The video id in a trailer URL: youtube.com/watch?v=ID, youtu.be/ID, /embed/ID, /v/ID, /shorts/ID,
    /// or Kodi's plugin://plugin.video.youtube/?videoid=ID. Null for anything else.
    /// </summary>
    public static string? ExtractId(string? url)
    {
        if (string.IsNullOrWhiteSpace(url)) return null;
        url = url.Trim();
        if (!url.Contains("://", StringComparison.Ordinal)) url = "https://" + url;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u)) return null;

        var host = u.Host.ToLowerInvariant();
        if (host.StartsWith("www.", StringComparison.Ordinal)) host = host[4..];
        else if (host.StartsWith("m.", StringComparison.Ordinal)) host = host[2..];
        else if (host.StartsWith("music.", StringComparison.Ordinal)) host = host[6..];

        string? id = null;
        if (host == "youtu.be")
            id = FirstSegment(u.AbsolutePath);
        else if (host is "youtube.com" or "youtube-nocookie.com")
        {
            var path = u.AbsolutePath;
            if (path.Equals("/watch", StringComparison.OrdinalIgnoreCase)) id = Query(u, "v");
            else
                foreach (var prefix in new[] { "/embed/", "/v/", "/shorts/", "/live/" })
                    if (path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) { id = FirstSegment(path[(prefix.Length - 1)..]); break; }
        }
        else if (u.Scheme == "plugin" && host == "plugin.video.youtube")
            id = Query(u, "videoid") ?? Query(u, "video_id");

        return IsValidId(id) ? id : null;
    }

    private static string? FirstSegment(string path)
    {
        var parts = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 0 ? parts[0] : null;
    }

    private static string? Query(Uri u, string name)
    {
        foreach (var pair in u.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var eq = pair.IndexOf('=');
            if (eq > 0 && pair[..eq].Equals(name, StringComparison.OrdinalIgnoreCase)) return Uri.UnescapeDataString(pair[(eq + 1)..]);
        }
        return null;
    }

    /// <summary>Remote trailers with a YouTube id, de-duplicated, in Jellyfin's order.</summary>
    public static List<TrailerRef> Trailers(IEnumerable<JfTrailer>? remote)
    {
        var list = new List<TrailerRef>();
        foreach (var t in remote ?? [])
            if (ExtractId(t.Url) is { } id && list.All(x => x.YoutubeId != id))
                list.Add(new TrailerRef(string.IsNullOrWhiteSpace(t.Name) ? "Trailer" : t.Name.Trim(), id));
        return list;
    }

    /// <summary>The status /api/yt/stream answers for a failed yt-resolver stream: 404 and 422 (no playable version) pass, the rest is 502.</summary>
    public static int StreamErrorStatus(int upstream) => upstream is 404 or 422 ? upstream : 502;

    /// <summary>The "error" text of a yt-resolver error body ({"error":"..."}), at most 300 characters; null when there is none.</summary>
    public static string? ResolverErrorText(string? body)
    {
        if (string.IsNullOrWhiteSpace(body)) return null;
        try
        {
            var text = System.Text.Json.Nodes.JsonNode.Parse(body)?["error"] is System.Text.Json.Nodes.JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : null;
            return string.IsNullOrEmpty(text) ? null : text.Length > 300 ? text[..300] : text;
        }
        catch (System.Text.Json.JsonException)
        {
            return null;
        }
    }

    public static string RecapQuery(string seriesName, int? season) =>
        season is { } n ? $"{seriesName} season {n} recap" : $"{seriesName} recap";

    /// <summary>Search results between 1 and 15 minutes long, best three in search order.</summary>
    public static List<RecapVideo> PickRecaps(IEnumerable<YtSearchResult> results) =>
        results
            .Where(r => IsValidId(r.Id) && r.DurationSec is >= RecapMinSec and <= RecapMaxSec)
            .DistinctBy(r => r.Id)
            .Take(3)
            .Select(r => new RecapVideo(r.Id!, r.Title ?? "", r.Channel ?? "", (int)Math.Round(r.DurationSec!.Value)))
            .ToList();
}
