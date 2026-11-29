using System.Text.Json;
using System.Text.Json.Serialization;

namespace Terminal.Windows;

/// <summary>
/// terminal.json: %LOCALAPPDATA%\Terminal\terminal.json, falling back to a copy next to Terminal.exe.
/// Every field is optional.
/// </summary>
public sealed class Settings
{
    public const string DefaultServer = "http://localhost:7335";

    /// <summary>The Terminal server (the Docker container) to show, e.g. "http://localhost:7335" or "http://192.168.1.20:7335".</summary>
    public string Server { get; set; } = DefaultServer;

    /// <summary>Turns on the WebView2 context menu, F12 and the browser shortcuts (debugging only).</summary>
    public bool Devtools { get; set; }

    /// <summary>
    /// The PIN gate's device key (the server's TRANSIT_DEVICE_KEY): sent as X-Transit-Device with every request to the
    /// server origin, so this app skips the web sign-in. Set by install.ps1; a secret, never logged or shown.
    /// </summary>
    public string? DeviceKey { get; set; }

    /// <summary>Server URL without a trailing slash; a bare host:port gets http://.</summary>
    [JsonIgnore]
    public string ServerUrl => NormalizeServer(Server);

    /// <summary>The file these settings came from (or would be written to).</summary>
    [JsonIgnore]
    public string Path { get; set; } = "";

    public static string NormalizeServer(string? s)
    {
        var v = (s ?? "").Trim().TrimEnd('/');
        if (v.Length == 0) return DefaultServer;
        return v.Contains("://", StringComparison.Ordinal) ? v : "http://" + v;
    }

    public static Settings Load()
    {
        string[] candidates =
        [
            System.IO.Path.Combine(Program.DataDir, "terminal.json"),
            System.IO.Path.Combine(AppContext.BaseDirectory, "terminal.json"),
        ];
        foreach (var path in candidates)
        {
            try
            {
                if (!File.Exists(path)) continue;
                var s = JsonSerializer.Deserialize(File.ReadAllText(path), AppJson.Default.Settings) ?? new Settings();
                s.Path = path;
                return s;
            }
            catch (JsonException e)
            {
                MessageBox.Show($"{path} could not be read, using defaults.\n\n{e.Message}", "Terminal", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }
        return new Settings { Path = candidates[0] };
    }
}

/// <summary>Window placement, remembered per user.</summary>
public sealed class Placement
{
    public int X { get; set; }
    public int Y { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public bool Maximized { get; set; }

    static string File => System.IO.Path.Combine(Program.DataDir, "window.json");

    public static Placement? Load()
    {
        try { return System.IO.File.Exists(File) ? JsonSerializer.Deserialize(System.IO.File.ReadAllText(File), AppJson.Default.Placement) : null; }
        catch { return null; }
    }

    public void Save()
    {
        try { System.IO.File.WriteAllText(File, JsonSerializer.Serialize(this, AppJson.Default.Placement)); }
        catch { /* not fatal */ }
    }
}

[JsonSourceGenerationOptions(PropertyNameCaseInsensitive = true, PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, WriteIndented = true, ReadCommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true)]
[JsonSerializable(typeof(Settings))]
[JsonSerializable(typeof(Placement))]
internal partial class AppJson : JsonSerializerContext;
