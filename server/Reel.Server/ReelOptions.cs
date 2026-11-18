namespace Reel.Server;

public sealed record ReelOptions(int Port, string JellyfinUrl, string JellyfinInternalUrl, string DataDir, string WebDir)
{
    public const string Version = "0.1.0";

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
            Path.GetFullPath(data), Path.GetFullPath(web));
    }
}
