using System.Text;
using System.Text.Json.Serialization.Metadata;
using System.Text.RegularExpressions;

namespace Terminal.Server;

/// <summary>What Unmanic is doing right now: running files (full path when known) and the queue.</summary>
internal sealed record UnmanicSnapshot(List<(string? Path, string Name, int? Percent)> Running, List<string> Pending);

/// <summary>
/// Whether a movie, episode or show has been transcoded: Unmanic's workers, queue and history,
/// plus the video codec Jellyfin reports. Unmanic being down never fails a request.
/// </summary>
public sealed partial class TranscodeService(UpstreamHttp http, JellyfinApi jf, TerminalOptions opts, ILogger<TranscodeService> log)
{
    private const string Service = "Unmanic";
    private static readonly TimeSpan LiveTtl = TimeSpan.FromSeconds(3), HistoryTtl = TimeSpan.FromSeconds(60);

    private readonly SemaphoreSlim _lock = new(1, 1);
    private (DateTime At, UnmanicSnapshot? Value) _live;
    private (DateTime At, Dictionary<string, bool>? Value) _history;

    [GeneratedRegex(@"-i\s+(?:'([^']+)'|""([^""]+)"")")]
    private static partial Regex InputArg();

    /// <summary>Null when Jellyfin does not know the item or it is not a movie, episode, season or series.</summary>
    public async Task<TranscodeResponse?> StatusAsync(string itemId, string token, CancellationToken ct)
    {
        // /Items/{id} without a userId answers 400 on Jellyfin with an API key, so query by ids.
        var item = (await jf.QueryItemsAsync($"ids={Uri.EscapeDataString(itemId)}&fields=Path,MediaStreams", token, ct)).FirstOrDefault();
        if (item is null) return null;

        var isShow = item.Type is "Series" or "Season";
        List<JfItem> files;
        if (isShow)
            files = await jf.QueryItemsAsync($"parentId={Uri.EscapeDataString(itemId)}&recursive=true&includeItemTypes=Episode&fields=Path,MediaStreams", token, ct);
        else if (item.Type is "Movie" or "Episode")
            files = [item];
        else
            return null;
        files = files.Where(f => !string.IsNullOrWhiteSpace(f.Path)).ToList();

        var live = await LiveAsync(ct);
        var history = live is null ? null : await HistoryAsync(ct);
        var rows = files.Select(f => (Item: f, Result: Classify(f, live, history))).ToList();

        var done = rows.Count(r => r.Result.Status == "done");
        if (!isShow)
        {
            var (status1, progress1) = rows.Count == 1 ? rows[0].Result : ("pending", (int?)null);
            return new TranscodeResponse(status1, progress1, done, 1, []);
        }

        var episodes = rows.Select(r => new TranscodeEpisode(r.Item.Id, r.Result.Status, r.Result.Progress)).ToList();
        var running = episodes.FirstOrDefault(e => e.Status == "transcoding");
        var status = running is not null ? "transcoding"
            : episodes.Any(e => e.Status == "queued") ? "queued"
            : episodes.Count > 0 && done == episodes.Count ? "done"
            : episodes.Any(e => e.Status == "failed") ? "failed"
            : "pending";
        return new TranscodeResponse(status, running?.Progress, done, episodes.Count, episodes);
    }

    private (string Status, int? Progress) Classify(JfItem f, UnmanicSnapshot? live, Dictionary<string, bool>? history)
    {
        var n = f.Type == "Movie" ? 2 : 3;
        var path = f.Path!;
        var name = Base(path);
        var tail = Tail(path, n);

        if (live is not null)
        {
            foreach (var w in live.Running)
                if (w.Path is not null ? Tail(w.Path, n) == tail : w.Name == name)
                    return ("transcoding", w.Percent);
            foreach (var p in live.Pending)
                if (Tail(p, n) == tail) return ("queued", null);
        }

        var codec = f.MediaStreams?.FirstOrDefault(s => string.Equals(s.Type, "Video", StringComparison.OrdinalIgnoreCase))?.Codec;
        if (string.Equals(codec, opts.TranscodeTargetCodec, StringComparison.OrdinalIgnoreCase)) return ("done", null);

        if (history is not null && history.TryGetValue(name, out var ok) && !ok) return ("failed", null);
        return ("pending", null);
    }

    private async Task<UnmanicSnapshot?> LiveAsync(CancellationToken ct)
    {
        await _lock.WaitAsync(ct);
        try
        {
            if (_live.At != default && DateTime.UtcNow - _live.At < LiveTtl) return _live.Value;
            UnmanicSnapshot? snap = null;
            try
            {
                var workers = await SendAsync("/unmanic/api/v2/workers/status", null, UpstreamJson.Default.UnmanicWorkersResponse, ct);
                var pending = await SendAsync("/unmanic/api/v2/pending/tasks", """{"start":0,"length":1000}""", UpstreamJson.Default.UnmanicTasksResponse, ct);
                var running = new List<(string?, string, int?)>();
                foreach (var w in workers.WorkersStatus ?? [])
                {
                    if (w.Idle) continue;
                    var m = string.IsNullOrEmpty(w.CurrentCommand) ? null : InputArg().Match(w.CurrentCommand);
                    var path = m is { Success: true } ? (m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value) : null;
                    var name = path is not null ? Base(path) : w.CurrentFile ?? "";
                    if (name.Length == 0) continue;
                    running.Add((path, name, w.Subprocess?.Percent is { } p ? (int)Math.Clamp(p, 0, 100) : null));
                }
                snap = new UnmanicSnapshot(running, (pending.Results ?? []).Where(t => !string.IsNullOrEmpty(t.Abspath)).Select(t => t.Abspath!).ToList());
            }
            catch (UpstreamException e)
            {
                log.LogWarning("Unmanic status unavailable: {Message}", e.Message);
            }
            _live = (DateTime.UtcNow, snap);
            return snap;
        }
        finally { _lock.Release(); }
    }

    private async Task<Dictionary<string, bool>?> HistoryAsync(CancellationToken ct)
    {
        await _lock.WaitAsync(ct);
        try
        {
            if (_history.At != default && DateTime.UtcNow - _history.At < HistoryTtl) return _history.Value;
            Dictionary<string, bool>? map = null;
            try
            {
                var res = await SendAsync("/unmanic/api/v2/history/tasks",
                    """{"start":0,"length":500,"order_by":"finish_time","order_direction":"desc"}""", UpstreamJson.Default.UnmanicTasksResponse, ct);
                map = new Dictionary<string, bool>(StringComparer.Ordinal);
                foreach (var t in (res.Results ?? []).Where(t => !string.IsNullOrEmpty(t.TaskLabel)).OrderByDescending(t => t.FinishTime ?? 0))
                    map.TryAdd(t.TaskLabel!, t.TaskSuccess ?? true); // newest entry per file wins
            }
            catch (UpstreamException e)
            {
                log.LogWarning("Unmanic history unavailable: {Message}", e.Message);
            }
            _history = (DateTime.UtcNow, map);
            return map;
        }
        finally { _lock.Release(); }
    }

    private async Task<T> SendAsync<T>(string path, string? postBody, JsonTypeInfo<T> type, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(postBody is null ? HttpMethod.Get : HttpMethod.Post, opts.UnmanicUrl + path);
        if (postBody is not null) req.Content = new StringContent(postBody, Encoding.UTF8, "application/json");
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        Http.EnsureOk(res, Service);
        return await Http.ReadAsync(res, type, Service, ct);
    }

    private static string Base(string path) => Tail(path, 1);

    /// <summary>The last n path segments, normalised to '/'. Roots differ between Jellyfin and Unmanic.</summary>
    public static string Tail(string path, int n) =>
        string.Join('/', path.Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries).TakeLast(n));
}
