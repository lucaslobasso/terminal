using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;

namespace Terminal.Server;

/// <summary>Shared HTTP clients for calls to Jellyfin, Radarr, Sonarr and yt-resolver. Tests swap the handler.</summary>
public sealed class UpstreamHttp
{
    public UpstreamHttp(HttpMessageHandler handler)
    {
        Api = new HttpClient(handler, disposeHandler: false) { Timeout = TimeSpan.FromSeconds(30) };
        // Streams last as long as the viewer watches; the request's own abort token ends them.
        Stream = new HttpClient(handler, disposeHandler: false) { Timeout = Timeout.InfiniteTimeSpan };
    }

    public static UpstreamHttp CreateDefault() =>
        new(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5), AutomaticDecompression = DecompressionMethods.None });

    public HttpClient Api { get; }
    public HttpClient Stream { get; }
}

/// <summary>An upstream service failed or answered something unexpected (maps to 502).</summary>
public sealed class UpstreamException(string message, Exception? inner = null) : Exception(message, inner);

internal static class Http
{
    public static async Task<T> ReadAsync<T>(HttpResponseMessage res, JsonTypeInfo<T> type, string service, CancellationToken ct)
    {
        try
        {
            await using var s = await res.Content.ReadAsStreamAsync(ct);
            return await JsonSerializer.DeserializeAsync(s, type, ct) ?? throw new UpstreamException($"{service} returned an empty answer");
        }
        catch (JsonException e)
        {
            throw new UpstreamException($"{service} returned invalid JSON", e);
        }
    }

    public static async Task<HttpResponseMessage> SendAsync(HttpClient http, HttpRequestMessage req, string service, CancellationToken ct,
        HttpCompletionOption completion = HttpCompletionOption.ResponseContentRead)
    {
        try
        {
            return await http.SendAsync(req, completion, ct);
        }
        catch (Exception e) when (e is HttpRequestException || (e is TaskCanceledException && !ct.IsCancellationRequested))
        {
            throw new UpstreamException($"{service} is unreachable", e);
        }
    }

    public static void EnsureOk(HttpResponseMessage res, string service)
    {
        if (!res.IsSuccessStatusCode) throw new UpstreamException($"{service} answered {(int)res.StatusCode}");
    }
}

/// <summary>Jellyfin calls made by the server, either with a caller's token or with JELLYFIN_API_KEY.</summary>
public sealed class JellyfinApi(UpstreamHttp http, TerminalOptions opts)
{
    private const string Service = "Jellyfin";
    private readonly string _base = opts.JellyfinInternalUrl;

    public string? ApiKey => opts.JellyfinApiKey;

    private HttpRequestMessage Request(HttpMethod method, string pathAndQuery, string token)
    {
        if (token.Contains('"') || token.Contains('\r') || token.Contains('\n')) throw new UpstreamException("invalid Jellyfin token");
        var req = new HttpRequestMessage(method, _base + pathAndQuery);
        req.Headers.TryAddWithoutValidation("Authorization", $"MediaBrowser Token=\"{token}\"");
        return req;
    }

    /// <summary>One item, or null when Jellyfin does not know it (or this token may not see it).</summary>
    public async Task<JfItem?> GetItemAsync(string itemId, string token, string? userId, string? fields, CancellationToken ct)
    {
        var q = new StringBuilder($"/Items/{Uri.EscapeDataString(itemId)}?");
        if (userId is not null) q.Append("userId=").Append(Uri.EscapeDataString(userId)).Append('&');
        if (fields is not null) q.Append("fields=").Append(fields);
        using var req = Request(HttpMethod.Get, q.ToString().TrimEnd('&', '?'), token);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        if (res.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.BadRequest) return null;
        Http.EnsureOk(res, Service);
        return await Http.ReadAsync(res, UpstreamJson.Default.JfItem, Service, ct);
    }

    /// <summary>GET /Items with the given query string (without the leading '?').</summary>
    public async Task<List<JfItem>> QueryItemsAsync(string query, string token, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, "/Items?" + query, token);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        Http.EnsureOk(res, Service);
        return (await Http.ReadAsync(res, UpstreamJson.Default.JfItemsResult, Service, ct)).Items;
    }

    public async Task<List<JfUser>> GetUsersAsync(string token, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, "/Users", token);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        Http.EnsureOk(res, Service);
        return await Http.ReadAsync(res, UpstreamJson.Default.ListJfUser, Service, ct);
    }

    /// <summary>Jellyfin's visible scheduled tasks (the library scan is Key "RefreshLibrary").</summary>
    public async Task<List<JfTask>> GetScheduledTasksAsync(string token, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, "/ScheduledTasks?isHidden=false", token);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        Http.EnsureOk(res, Service);
        return await Http.ReadAsync(res, UpstreamJson.Default.ListJfTask, Service, ct);
    }

    /// <summary>GET a path answering {"Items": [...]} (/Items, /UserItems/Resume, /Shows/NextUp).</summary>
    public async Task<List<JfItem>> GetListAsync(string pathAndQuery, string token, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, pathAndQuery, token);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        Http.EnsureOk(res, Service);
        return (await Http.ReadAsync(res, UpstreamJson.Default.JfItemsResult, Service, ct)).Items;
    }

    /// <summary>GET a path answering a bare array of items (/Items/Latest).</summary>
    public async Task<List<JfItem>> GetArrayAsync(string pathAndQuery, string token, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, pathAndQuery, token);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        Http.EnsureOk(res, Service);
        return await Http.ReadAsync(res, UpstreamJson.Default.ListJfItem, Service, ct);
    }

    /// <summary>An image's bytes (path "/Items/{id}/Images/{type}?..."), or null when Jellyfin has none (4xx).</summary>
    public async Task<byte[]?> GetImageAsync(string pathAndQuery, string token, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, pathAndQuery, token);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        if ((int)res.StatusCode is >= 400 and < 500) return null;
        Http.EnsureOk(res, Service);
        if (res.Content.Headers.ContentLength is > 4 * 1024 * 1024) return null;
        return await res.Content.ReadAsByteArrayAsync(ct);
    }

    /// <summary>The user's Continue Watching (partly played) movies and episodes.</summary>
    public async Task<List<JfItem>> GetResumeAsync(string userId, string token, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get,
            $"/UserItems/Resume?userId={Uri.EscapeDataString(userId)}&includeItemTypes=Movie,Episode&limit=1000&enableImages=false", token);
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        Http.EnsureOk(res, Service);
        return (await Http.ReadAsync(res, UpstreamJson.Default.JfItemsResult, Service, ct)).Items;
    }

    /// <summary>
    /// Marks an item played for a user at the given time (Letterboxd sync). Jellyfin 10.9+: POST /UserPlayedItems/{id}?userId=;
    /// on a 404 the pre-10.9 route POST /Users/{userId}/PlayedItems/{id}. False when Jellyfin does not know the item.
    /// </summary>
    public async Task<bool> MarkPlayedAsync(string itemId, string userId, DateTimeOffset? playedAt, string token, CancellationToken ct)
    {
        var date = playedAt is { } at ? "datePlayed=" + Uri.EscapeDataString(at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", System.Globalization.CultureInfo.InvariantCulture)) : "";
        var item = Uri.EscapeDataString(itemId);
        var user = Uri.EscapeDataString(userId);
        foreach (var path in new[]
                 {
                     $"/UserPlayedItems/{item}?userId={user}" + (date.Length > 0 ? "&" + date : ""),
                     $"/Users/{user}/PlayedItems/{item}" + (date.Length > 0 ? "?" + date : ""),
                 })
        {
            using var req = Request(HttpMethod.Post, path, token);
            using var res = await Http.SendAsync(http.Api, req, Service, ct);
            if (res.StatusCode == HttpStatusCode.NotFound) continue;
            Http.EnsureOk(res, Service);
            return true;
        }
        return false;
    }

    /// <summary>Asks Jellyfin to rescan its libraries so removed files disappear. Best effort.</summary>
    public async Task<bool> RefreshLibraryAsync(string token, CancellationToken ct)
    {
        try
        {
            using var req = Request(HttpMethod.Post, "/Library/Refresh", token);
            using var res = await Http.SendAsync(http.Api, req, Service, ct);
            return res.IsSuccessStatusCode;
        }
        catch (UpstreamException)
        {
            return false;
        }
    }
}

/// <summary>Radarr or Sonarr API v3 (X-Api-Key).</summary>
public sealed class ArrApi(HttpClient http, ArrEndpoint ep, string service)
{
    public string Service { get; } = service;

    private HttpRequestMessage Request(HttpMethod method, string pathAndQuery)
    {
        var req = new HttpRequestMessage(method, ep.Url + pathAndQuery);
        req.Headers.TryAddWithoutValidation("X-Api-Key", ep.ApiKey);
        return req;
    }

    public async Task<T> GetAsync<T>(string pathAndQuery, JsonTypeInfo<T> type, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, pathAndQuery);
        using var res = await Http.SendAsync(http, req, Service, ct);
        Http.EnsureOk(res, Service);
        return await Http.ReadAsync(res, type, Service, ct);
    }

    /// <summary>GET that answers null on a 404 (an unknown id) instead of throwing.</summary>
    public async Task<T?> GetOrNullAsync<T>(string pathAndQuery, JsonTypeInfo<T> type, CancellationToken ct) where T : class
    {
        using var req = Request(HttpMethod.Get, pathAndQuery);
        using var res = await Http.SendAsync(http, req, Service, ct);
        if (res.StatusCode == HttpStatusCode.NotFound) return null;
        Http.EnsureOk(res, Service);
        return await Http.ReadAsync(res, type, Service, ct);
    }

    /// <summary>DELETE; a 404 counts as already gone and returns false.</summary>
    public async Task<bool> DeleteAsync(string pathAndQuery, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Delete, pathAndQuery);
        using var res = await Http.SendAsync(http, req, Service, ct);
        if (res.StatusCode == HttpStatusCode.NotFound) return false;
        Http.EnsureOk(res, Service);
        return true;
    }

    public async Task PutAsync<T>(string pathAndQuery, T body, JsonTypeInfo<T> type, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Put, pathAndQuery);
        req.Content = new StringContent(JsonSerializer.Serialize(body, type), Encoding.UTF8, "application/json");
        using var res = await Http.SendAsync(http, req, Service, ct);
        Http.EnsureOk(res, Service);
    }

    /// <summary>POST a JSON body and read the answer. A 4xx carries the app's own error text (e.g. "already been added").</summary>
    public async Task<TRes> PostAsync<TReq, TRes>(string pathAndQuery, TReq body, JsonTypeInfo<TReq> reqType, JsonTypeInfo<TRes> resType, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Post, pathAndQuery);
        req.Content = new StringContent(JsonSerializer.Serialize(body, reqType), Encoding.UTF8, "application/json");
        using var res = await Http.SendAsync(http, req, Service, ct);
        if (!res.IsSuccessStatusCode)
        {
            var detail = (int)res.StatusCode is >= 400 and < 500 ? ArrErrorText(await res.Content.ReadAsStringAsync(ct)) : null;
            throw new UpstreamException($"{Service} answered {(int)res.StatusCode}{(detail is null ? "" : ": " + detail)}");
        }
        return await Http.ReadAsync(res, resType, Service, ct);
    }

    /// <summary>The first errorMessage of a Radarr/Sonarr validation answer ([{"errorMessage":"..."}] or {"message":"..."}).</summary>
    public static string? ArrErrorText(string body)
    {
        try
        {
            var node = System.Text.Json.Nodes.JsonNode.Parse(body);
            var first = node is System.Text.Json.Nodes.JsonArray { Count: > 0 } a ? a[0] : node;
            var text = DiscoverMap.Str(first?["errorMessage"]) ?? DiscoverMap.Str(first?["message"]);
            return text is null ? null : text.Length > 200 ? text[..200] : text;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}

/// <summary>The yt-resolver sidecar (search and stream YouTube videos).</summary>
public sealed class YtResolver(UpstreamHttp http, TerminalOptions opts)
{
    private const string Service = "yt-resolver";

    private HttpRequestMessage Request(HttpMethod method, string pathAndQuery)
    {
        var req = new HttpRequestMessage(method, opts.YtResolverUrl + pathAndQuery);
        if (opts.YtResolverToken is { } t) req.Headers.TryAddWithoutValidation("X-Resolver-Token", t);
        return req;
    }

    public async Task<List<YtSearchResult>> SearchAsync(string query, int limit, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, $"/search?q={Uri.EscapeDataString(query)}&limit={limit}");
        using var res = await Http.SendAsync(http.Api, req, Service, ct);
        Http.EnsureOk(res, Service);
        return await Http.ReadAsync(res, UpstreamJson.Default.ListYtSearchResult, Service, ct);
    }

    /// <summary>Opens the video stream; the caller owns (and disposes) the response.</summary>
    public async Task<HttpResponseMessage> OpenStreamAsync(string youtubeId, string quality, string? range, string? ifRange, CancellationToken ct)
    {
        using var req = Request(HttpMethod.Get, $"/stream/{youtubeId}?kind=video&q={quality}");
        if (!string.IsNullOrEmpty(range)) req.Headers.TryAddWithoutValidation("Range", range);
        if (!string.IsNullOrEmpty(ifRange)) req.Headers.TryAddWithoutValidation("If-Range", ifRange);
        return await Http.SendAsync(http.Stream, req, Service, ct, HttpCompletionOption.ResponseHeadersRead);
    }
}
