namespace Terminal.Server;

/// <summary>Copies an upstream response (status, media headers, body) to the client, then disposes it.</summary>
public sealed class StreamProxyResult(HttpResponseMessage upstream) : IResult
{
    private static readonly string[] PassHeaders =
        ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Cache-Control"];

    public async Task ExecuteAsync(HttpContext http)
    {
        using (upstream)
        {
            var res = http.Response;
            res.StatusCode = (int)upstream.StatusCode;
            foreach (var name in PassHeaders)
            {
                if (upstream.Headers.TryGetValues(name, out var v) || upstream.Content.Headers.TryGetValues(name, out v))
                    res.Headers[name] = v.ToArray();
            }
            var ct = http.RequestAborted;
            try
            {
                await using var body = await upstream.Content.ReadAsStreamAsync(ct);
                await body.CopyToAsync(res.Body, 64 * 1024, ct);
            }
            catch (Exception e) when (e is OperationCanceledException or IOException or HttpRequestException)
            {
                // The viewer seeked or closed the player, or the sidecar went away mid-stream. Nothing to send.
                http.Abort();
            }
        }
    }
}
