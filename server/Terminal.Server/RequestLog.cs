namespace Terminal.Server;

/// <summary>The one-line log of a refused change request (Program.cs). Pure, so it is unit-tested.</summary>
public static class RequestLog
{
    /// <summary>Changes under /api only: no GET/HEAD/OPTIONS, and not the remote log itself.</summary>
    public static bool Logged(string method, PathString path) =>
        !HttpMethods.IsGet(method) && !HttpMethods.IsHead(method) && !HttpMethods.IsOptions(method)
        && path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase)
        && !path.StartsWithSegments("/api/log", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// e.g. "POST /api/delete/abc -> 401 (device key: no, origin: null)". The path only (ids, no query string),
    /// never a header value.
    /// </summary>
    public static string Line(string method, PathString path, int status, bool deviceHeader, string? origin) =>
        $"{method} {RemoteLog.Clean(path.Value, 200)} -> {status} (device key: {(deviceHeader ? "yes" : "no")}, origin: {(string.IsNullOrEmpty(origin) ? "none" : RemoteLog.Clean(origin, 80))})";
}
