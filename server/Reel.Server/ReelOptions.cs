namespace Reel.Server;

/// <summary>A Radarr or Sonarr instance: base URL (no trailing slash) and API key.</summary>
public sealed record ArrEndpoint(string Url, string ApiKey);

public sealed record ReelOptions(int Port, string JellyfinUrl, string JellyfinInternalUrl, string DataDir, string WebDir)
{
    public const string Version = "0.1.0";

    /// <summary>Jellyfin API key for server-side work (auto-remove, library refresh). Optional.</summary>
    public string? JellyfinApiKey { get; init; }
    public ArrEndpoint? Radarr { get; init; }
    public ArrEndpoint? Sonarr { get; init; }
    /// <summary>yt-resolver sidecar base URL (no trailing slash). Optional.</summary>
    public string? YtResolverUrl { get; init; }
    public string? YtResolverToken { get; init; }

    public bool CanDelete => Radarr is not null || Sonarr is not null;
    public bool CanYouTube => YtResolverUrl is not null;
    public bool CanAutoRemove => JellyfinApiKey is not null && CanDelete;

    public static ReelOptions From(IConfiguration c)
    {
        var jellyfin = c["JELLYFIN_URL"]?.Trim().TrimEnd('/');
        if (string.IsNullOrEmpty(jellyfin))
            throw new InvalidOperationException(
                "JELLYFIN_URL is required: set it to the address devices on your network use to reach Jellyfin, e.g. http://192.168.1.10:8096, " +
                "or to just a port such as :8096 when Jellyfin runs on the same machine as Reel");

        var internalUrl = c["JELLYFIN_INTERNAL_URL"]?.Trim().TrimEnd('/');

        // ":8096" means "same host the device reached Reel on, this port"; clients resolve it, so it
        // survives LAN IP changes. The server then needs its own way to reach Jellyfin.
        if (jellyfin.StartsWith(':'))
        {
            if (!int.TryParse(jellyfin.AsSpan(1), out var jp) || jp is < 1 or > 65535)
                throw new InvalidOperationException($"JELLYFIN_URL '{jellyfin}' is not a valid port; use e.g. :8096");
            if (string.IsNullOrEmpty(internalUrl))
                throw new InvalidOperationException(
                    "JELLYFIN_URL is only a port, so JELLYFIN_INTERNAL_URL is required, e.g. http://jellyfin:8096 or http://localhost:8096");
        }

        var port = int.TryParse(c["REEL_PORT"], out var p) && p is > 0 and < 65536 ? p : 7335;
        var data = c["REEL_DATA"];
        if (string.IsNullOrWhiteSpace(data))
            data = Environment.GetEnvironmentVariable("DOTNET_RUNNING_IN_CONTAINER") == "true" ? "/data" : "./data";
        var web = c["REEL_WEB"];
        if (string.IsNullOrWhiteSpace(web)) web = Path.Combine(AppContext.BaseDirectory, "wwwroot");

        return new ReelOptions(port, jellyfin, string.IsNullOrEmpty(internalUrl) ? jellyfin : internalUrl,
            Path.GetFullPath(data), Path.GetFullPath(web))
        {
            JellyfinApiKey = Opt(c, "JELLYFIN_API_KEY"),
            Radarr = Arr(c, "RADARR"),
            Sonarr = Arr(c, "SONARR"),
            YtResolverUrl = Url(c, "YT_RESOLVER_URL"),
            YtResolverToken = Opt(c, "YT_RESOLVER_TOKEN"),
        };
    }

    private static string? Opt(IConfiguration c, string key) => c[key]?.Trim() is { Length: > 0 } v ? v : null;

    private static string? Url(IConfiguration c, string key)
    {
        var v = Opt(c, key)?.TrimEnd('/');
        if (v is null) return null;
        if (!Uri.TryCreate(v, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https"))
            throw new InvalidOperationException($"{key} '{v}' is not an http(s) URL, e.g. http://radarr:7878");
        return v;
    }

    // Both URL and key are needed; one without the other is a configuration mistake worth failing on.
    private static ArrEndpoint? Arr(IConfiguration c, string prefix)
    {
        var url = Url(c, prefix + "_URL");
        var key = Opt(c, prefix + "_API_KEY");
        if (url is null && key is null) return null;
        if (url is null || key is null)
            throw new InvalidOperationException($"{prefix}_URL and {prefix}_API_KEY must be set together");
        return new ArrEndpoint(url, key);
    }
}
