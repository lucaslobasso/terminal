using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;

namespace Terminal.Server;

/// <summary>The Jellyfin user behind a token.</summary>
public sealed record JellyfinUser(string Id, bool IsAdmin);

/// <summary>Turns a Jellyfin access token into its user, or null when the token is not valid.</summary>
public interface ITokenValidator
{
    /// <exception cref="JellyfinUnreachableException">Jellyfin could not be reached.</exception>
    Task<JellyfinUser?> ValidateAsync(string token, CancellationToken ct);
}

public sealed class JellyfinUnreachableException(Exception inner) : Exception("Jellyfin is unreachable", inner);

public sealed class JellyfinTokenValidator : ITokenValidator
{
    private const int MaxEntries = 1000;
    private static readonly TimeSpan Ttl = TimeSpan.FromMinutes(10);

    private readonly HttpClient _http;
    private readonly Uri _meUrl;
    private readonly ConcurrentDictionary<string, (JellyfinUser User, DateTime Expires)> _cache = new();

    public JellyfinTokenValidator(HttpClient http, string internalUrl)
    {
        _http = http;
        _meUrl = new Uri(internalUrl + "/Users/Me");
    }

    public async Task<JellyfinUser?> ValidateAsync(string token, CancellationToken ct)
    {
        if (_cache.TryGetValue(token, out var hit) && hit.Expires > DateTime.UtcNow) return hit.User;

        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, _meUrl);
            // Token is quoted in the header; reject anything that could break out of the quotes.
            if (token.Contains('"') || token.Contains('\r') || token.Contains('\n')) return null;
            req.Headers.TryAddWithoutValidation("Authorization", $"MediaBrowser Token=\"{token}\"");
            using var res = await _http.SendAsync(req, ct);
            if (res.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) return null;
            if (!res.IsSuccessStatusCode) throw new HttpRequestException($"Jellyfin answered {(int)res.StatusCode}");

            using var doc = await JsonDocument.ParseAsync(await res.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
            var id = doc.RootElement.TryGetProperty("Id", out var p) ? p.GetString() : null;
            if (string.IsNullOrEmpty(id)) return null;
            var admin = doc.RootElement.TryGetProperty("Policy", out var policy) && policy.ValueKind == JsonValueKind.Object &&
                        policy.TryGetProperty("IsAdministrator", out var a) && a.ValueKind == JsonValueKind.True;

            var user = new JellyfinUser(id, admin);
            if (_cache.Count >= MaxEntries) _cache.Clear();
            _cache[token] = (user, DateTime.UtcNow + Ttl);
            return user;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException && !ct.IsCancellationRequested)
        {
            throw new JellyfinUnreachableException(e);
        }
    }
}
