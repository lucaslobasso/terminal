using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Transit;

namespace Terminal.Server.Tests;

/// <summary>Terminal with the shared transit PIN gate switched on (a secret and a device key).</summary>
public sealed class GatedApp : TerminalApp
{
    public const string DeviceKey = "test-device-key";
    private readonly string _users = Path.Combine(Path.GetTempPath(), "terminal-transit-" + Guid.NewGuid().ToString("N") + ".json");

    public GatedApp() : base(withWeb: true) { }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureServices(s =>
        {
            var o = (TransitAuthOptions)s.Single(d => d.ServiceType == typeof(TransitAuthOptions)).ImplementationInstance!;
            o.Secret = "test-secret-test-secret-test-secret";
            o.DeviceKey = DeviceKey;
            o.UsersPath = _users;
            o.Iterations = 1000;
            s.RemoveAll<TransitAuth>();
            s.AddSingleton(new TransitAuth(o));
        });
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        try { File.Delete(_users); } catch { }
    }
}

public class GateOffTests
{
    [Fact]
    public async Task Without_a_secret_the_gate_is_off_and_the_api_needs_only_the_jellyfin_token()
    {
        using var app = new TerminalApp();
        var anon = app.CreateClient();
        var state = await anon.GetFromJsonAsync<JsonElement>("/api/auth/state");
        Assert.False(state.GetProperty("required").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await app.As("tok-alice").GetAsync("/api/capabilities")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/capabilities")).StatusCode);
    }
}

public class GateOnTests : IDisposable
{
    private readonly GatedApp _app = new();
    public void Dispose() => _app.Dispose();

    private async Task AddKai(HttpClient c) =>
        Assert.Equal(HttpStatusCode.Created, (await c.PostAsJsonAsync("/api/auth/admin/users", new { name = "kai", pin = "1234", jellyfinUser = "alex" })).StatusCode);

    private static HttpRequestMessage Get(string url, string? jf = null, string? device = null)
    {
        var r = new HttpRequestMessage(HttpMethod.Get, url);
        if (jf is not null) r.Headers.Add("X-Terminal-Token", jf);
        if (device is not null) r.Headers.Add("X-Transit-Device", device);
        return r;
    }

    [Fact]
    public async Task Letterboxd_radarr_feed_passes_the_gate_with_its_own_token_only()
    {
        await AddKai(_app.CreateClient());
        var token = _app.Services.GetRequiredService<Store>().GetOrCreateLetterboxdFeedToken();
        var anon = _app.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync("/api/letterboxd/radarr-list?token=" + token)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/letterboxd/radarr-list?token=nope")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/letterboxd/status")).StatusCode); // the rest stays gated
    }

    [Fact]
    public async Task Open_until_the_first_user_exists()
    {
        var c = _app.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await _app.As("tok-alice").GetAsync("/api/capabilities")).StatusCode);
        await AddKai(c);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.As("tok-alice").GetAsync("/api/capabilities")).StatusCode);
    }

    [Fact]
    public async Task Api_needs_a_session_cookie_or_the_device_key_on_top_of_the_jellyfin_token()
    {
        var c = _app.CreateClient();
        await AddKai(_app.CreateClient());
        var anon = _app.CreateClient();

        // No sign-in: the gate answers, whatever the Jellyfin token.
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.SendAsync(Get("/api/capabilities", "tok-alice"))).StatusCode);
        // Open paths: the Docker healthcheck, the TV update bundle, the sign-in state.
        Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync("/api/health")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync("/tv/manifest.json")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync("/")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync("/api/auth/state")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/config")).StatusCode);

        // Wrong PIN, then the right one.
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsJsonAsync("/api/auth/login", new { name = "kai", pin = "0000" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await c.PostAsJsonAsync("/api/auth/login", new { name = "kai", pin = "1234" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await c.SendAsync(Get("/api/capabilities", "tok-alice"))).StatusCode);
        // The Jellyfin token still decides who the Terminal user is.
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.SendAsync(Get("/api/capabilities"))).StatusCode);

        // A device skips the PIN; a wrong key does not.
        Assert.Equal(HttpStatusCode.OK, (await anon.SendAsync(Get("/api/capabilities", "tok-alice", GatedApp.DeviceKey))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.SendAsync(Get("/api/capabilities", "tok-alice", "nope"))).StatusCode);
    }

    [Fact]
    public async Task Media_token_opens_the_trailer_proxy_for_get_only_and_not_without_the_jellyfin_token()
    {
        var c = _app.CreateClient();
        await AddKai(_app.CreateClient());
        await c.PostAsJsonAsync("/api/auth/login", new { name = "kai", pin = "1234" });
        var token = (await c.GetFromJsonAsync<JsonElement>("/api/auth/token")).GetProperty("token").GetString()!;
        var anon = _app.CreateClient();
        var url = "/api/yt/stream/dQw4w9WgXcQ";

        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(url + "?token=tok-alice")).StatusCode);
        // Past the gate (the resolver is not configured in tests: 501), so the media token worked.
        Assert.Equal(HttpStatusCode.NotImplemented, (await anon.GetAsync(url + "?token=tok-alice&tt=" + Uri.EscapeDataString(token))).StatusCode);
        // The Jellyfin token is still required underneath.
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(url + "?tt=" + Uri.EscapeDataString(token))).StatusCode);
        // Never for writes.
        var put = new HttpRequestMessage(HttpMethod.Put, "/api/hidden/abc123?tt=" + Uri.EscapeDataString(token));
        put.Headers.Add("X-Terminal-Token", "tok-alice");
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.SendAsync(put)).StatusCode);
    }

    [Fact]
    public async Task Users_carry_their_jellyfin_profile_name_for_the_web_preselect()
    {
        var c = _app.CreateClient();
        await AddKai(_app.CreateClient());
        await c.PostAsJsonAsync("/api/auth/login", new { name = "kai", pin = "1234" });
        var users = await c.GetFromJsonAsync<JsonElement>("/api/auth/admin/users");
        Assert.Equal("alex", users[0].GetProperty("jellyfinUser").GetString());
    }

    // The installed TV app runs from file:// (Origin "null") and deletes with a POST carrying the Jellyfin token and
    // the device key, so the browser preflights it first.
    [Fact]
    public async Task Tv_delete_preflight_and_post_pass_the_gate_with_the_device_key()
    {
        await AddKai(_app.CreateClient());
        var anon = _app.CreateClient();

        var pre = new HttpRequestMessage(HttpMethod.Options, "/api/delete/abc?scope=series");
        pre.Headers.Add("Origin", "null");
        pre.Headers.Add("Access-Control-Request-Method", "POST");
        pre.Headers.Add("Access-Control-Request-Headers", "x-terminal-token,x-transit-device");
        var res = await anon.SendAsync(pre);
        Assert.True(res.IsSuccessStatusCode, res.StatusCode.ToString());
        Assert.Equal("*", res.Headers.GetValues("Access-Control-Allow-Origin").Single());
        Assert.Contains("POST", res.Headers.GetValues("Access-Control-Allow-Methods").Single());
        var allowed = res.Headers.GetValues("Access-Control-Allow-Headers").Single().ToLowerInvariant();
        Assert.Contains("x-terminal-token", allowed);
        Assert.Contains("x-transit-device", allowed);

        HttpRequestMessage Post(string? device)
        {
            var r = new HttpRequestMessage(HttpMethod.Post, "/api/delete/abc?scope=series");
            r.Headers.Add("Origin", "null");
            r.Headers.Add("X-Terminal-Token", "tok-admin");
            if (device is not null) r.Headers.Add("X-Transit-Device", device);
            return r;
        }
        // Past the gate and the admin check: this app has no Radarr/Sonarr, so the delete endpoint itself answers 501.
        var ok = await anon.SendAsync(Post(GatedApp.DeviceKey));
        Assert.Equal(HttpStatusCode.NotImplemented, ok.StatusCode);
        Assert.Equal("*", ok.Headers.GetValues("Access-Control-Allow-Origin").Single());
        // An install without the key (built before the PIN gate) is refused by the gate.
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.SendAsync(Post(null))).StatusCode);
        // A device session of a non-admin Jellyfin user is refused by the admin check.
        var alice = Post(GatedApp.DeviceKey);
        alice.Headers.Remove("X-Terminal-Token");
        alice.Headers.Add("X-Terminal-Token", "tok-alice");
        Assert.Equal(HttpStatusCode.Forbidden, (await anon.SendAsync(alice)).StatusCode);
    }
}
