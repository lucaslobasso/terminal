using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Terminal.Server;

namespace Terminal.Server.Tests;

public sealed class FakeValidator : ITokenValidator
{
    public Task<JellyfinUser?> ValidateAsync(string token, CancellationToken ct) => token switch
    {
        "tok-alice" => Task.FromResult<JellyfinUser?>(new JellyfinUser("alice", false)),
        "tok-bob" => Task.FromResult<JellyfinUser?>(new JellyfinUser("bob", false)),
        "tok-admin" => Task.FromResult<JellyfinUser?>(new JellyfinUser("admin", true)),
        "tok-admin2" => Task.FromResult<JellyfinUser?>(new JellyfinUser("admin2", true)),
        "tok-down" => throw new JellyfinUnreachableException(new HttpRequestException()),
        _ => Task.FromResult<JellyfinUser?>(null),
    };
}

public class TerminalApp : WebApplicationFactory<Program>
{
    public string DataDir { get; } = Directory.CreateTempSubdirectory("terminal-data-").FullName;
    public string? WebDir { get; }

    private readonly Dictionary<string, string?> _settings;

    /// <summary>Fake upstream (Jellyfin, Radarr, Sonarr, yt-resolver). Nothing real is ever called.</summary>
    public FakeHttp Upstream { get; } = new();

    public TerminalApp(bool withWeb = false, Dictionary<string, string?>? settings = null)
    {
        _settings = settings ?? [];
        if (withWeb)
        {
            WebDir = Directory.CreateTempSubdirectory("terminal-web-").FullName;
            File.WriteAllText(Path.Combine(WebDir, "index.html"), "<html>terminal-index</html>");
            Directory.CreateDirectory(Path.Combine(WebDir, "assets"));
            File.WriteAllText(Path.Combine(WebDir, "assets", "app-abc123.js"), "console.log(1)");
            Directory.CreateDirectory(Path.Combine(WebDir, "tv"));
            File.WriteAllText(Path.Combine(WebDir, "tv", "manifest.json"), "{\"version\":\"abc\",\"built\":1,\"shellMin\":1,\"files\":[]}");
            File.WriteAllText(Path.Combine(WebDir, "tv", "app.js"), "console.log(2)");
        }
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("JELLYFIN_URL", "http://jf.test:8096/");
        builder.UseSetting("TERMINAL_DATA", DataDir);
        builder.UseSetting("TERMINAL_WEB", WebDir ?? Path.Combine(DataDir, "no-web"));
        foreach (var (k, v) in _settings) builder.UseSetting(k, v);
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<ITokenValidator>();
            s.AddSingleton<ITokenValidator, FakeValidator>();
            s.RemoveAll<UpstreamHttp>();
            s.AddSingleton(new UpstreamHttp(Upstream));
        });
    }

    public HttpClient As(string? token)
    {
        var c = CreateClient();
        if (token is not null) c.DefaultRequestHeaders.Add("X-Terminal-Token", token);
        return c;
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(DataDir, true); if (WebDir is not null) Directory.Delete(WebDir, true); } catch { }
    }
}

internal static class Ext
{
    public static void RemoveAll<T>(this IServiceCollection s)
    {
        foreach (var d in s.Where(d => d.ServiceType == typeof(T)).ToList()) s.Remove(d);
    }
}

public class ApiTests : IDisposable
{
    private readonly TerminalApp _app = new();
    public void Dispose() => _app.Dispose();

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;

    [Fact]
    public async Task Config_and_health_need_no_auth()
    {
        var c = _app.As(null);
        var cfg = await Body(await c.GetAsync("/api/config"));
        Assert.True(cfg.GetProperty("terminal").GetBoolean());
        Assert.True(cfg.GetProperty("reel").GetBoolean()); // for clients from before the rename
        Assert.Equal("0.1.0", cfg.GetProperty("version").GetString());
        Assert.Equal("http://jf.test:8096", cfg.GetProperty("jellyfinUrl").GetString());
        var health = await c.GetAsync("/api/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        Assert.True((await Body(health)).GetProperty("ok").GetBoolean());
    }

    [Fact]
    public async Task Cors_allows_any_origin_including_null()
    {
        var req = new HttpRequestMessage(HttpMethod.Options, "/api/prefs");
        req.Headers.Add("Origin", "null");
        req.Headers.Add("Access-Control-Request-Method", "PUT");
        req.Headers.Add("Access-Control-Request-Headers", "x-terminal-token,content-type");
        var res = await _app.As(null).SendAsync(req);
        Assert.True(res.IsSuccessStatusCode);
        Assert.Equal("*", res.Headers.GetValues("Access-Control-Allow-Origin").Single());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("tok-bad")]
    public async Task Protected_routes_reject_missing_or_bad_token(string? token)
    {
        var res = await _app.As(token).GetAsync("/api/prefs");
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        res = await _app.As(token).GetAsync("/api/skip?itemId=abc");
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task Legacy_reel_token_header_is_still_accepted()
    {
        var c = _app.CreateClient();
        c.DefaultRequestHeaders.Add("X-Reel-Token", "tok-alice");
        Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/prefs")).StatusCode);
        c.DefaultRequestHeaders.Add("X-Terminal-Token", "tok-bad"); // the new header wins
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.GetAsync("/api/prefs")).StatusCode);
    }

    [Fact]
    public async Task Cors_allows_the_legacy_header()
    {
        var req = new HttpRequestMessage(HttpMethod.Options, "/api/prefs");
        req.Headers.Add("Origin", "null");
        req.Headers.Add("Access-Control-Request-Method", "GET");
        req.Headers.Add("Access-Control-Request-Headers", "x-reel-token");
        var res = await _app.As(null).SendAsync(req);
        Assert.True(res.IsSuccessStatusCode);
        Assert.Contains("x-reel-token", res.Headers.GetValues("Access-Control-Allow-Headers").Single(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Unreachable_jellyfin_is_502()
    {
        var res = await _app.As("tok-down").GetAsync("/api/prefs");
        Assert.Equal(HttpStatusCode.BadGateway, res.StatusCode);
    }

    [Theory]
    [InlineData("season")]
    [InlineData("item")]
    public async Task Skip_round_trip(string scope)
    {
        var c = _app.As("tok-alice");
        string Url(string kind) => $"/api/skip/{scope}/id-1/{kind}";
        string Get() => scope == "season" ? "/api/skip?itemId=ep-1&seasonId=id-1" : "/api/skip?itemId=id-1&seasonId=sea-9";
        JsonElement Pick(JsonElement root) => root.GetProperty(scope);

        var empty = Pick(await Body(await c.GetAsync(Get())));
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("intro").ValueKind);
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("credits").ValueKind);

        Assert.Equal(HttpStatusCode.NoContent, (await c.PutAsync(Url("intro"), Json("""{"a":0,"b":90000}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await c.PutAsync(Url("credits"), Json("""{"a":120000,"b":0}"""))).StatusCode);
        var got = Pick(await Body(await c.GetAsync(Get())));
        Assert.Equal(90000, got.GetProperty("intro").GetProperty("b").GetInt32());
        Assert.Equal(120000, got.GetProperty("credits").GetProperty("a").GetInt32());

        await c.PutAsync(Url("intro"), Json("""{"a":5,"b":6}"""));
        got = Pick(await Body(await c.GetAsync(Get())));
        Assert.Equal(5, got.GetProperty("intro").GetProperty("a").GetInt32());

        // Marks are shared: another user sees them.
        var bobSees = Pick(await Body(await _app.As("tok-bob").GetAsync(Get())));
        Assert.Equal(6, bobSees.GetProperty("intro").GetProperty("b").GetInt32());

        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync(Url("intro"))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync(Url("credits"))).StatusCode);
        got = Pick(await Body(await c.GetAsync(Get())));
        Assert.Equal(JsonValueKind.Null, got.GetProperty("intro").ValueKind);
        Assert.Equal(JsonValueKind.Null, got.GetProperty("credits").ValueKind);
    }

    [Theory]
    [InlineData("/api/skip/season/s1/outro", """{"a":1,"b":2}""")]
    [InlineData("/api/skip/season/s1/intro", """{"a":-1,"b":2}""")]
    [InlineData("/api/skip/season/s1/intro", """{"a":1,"b":86400001}""")]
    [InlineData("/api/skip/season/s1/intro", """{"a":1.5,"b":2}""")]
    [InlineData("/api/skip/season/s1/intro", """{"a":1}""")]
    [InlineData("/api/skip/season/s1/intro", "not json")]
    [InlineData("/api/skip/season/bad_id/intro", """{"a":1,"b":2}""")]
    [InlineData("/api/skip/item/has%20space/intro", """{"a":1,"b":2}""")]
    public async Task Skip_validation_failures_are_400(string url, string body)
    {
        var res = await _app.As("tok-alice").PutAsync(url, Json(body));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task Skip_id_too_long_and_max_value_boundaries()
    {
        var c = _app.As("tok-alice");
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PutAsync($"/api/skip/item/{new string('a', 65)}/intro", Json("""{"a":1,"b":2}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await c.PutAsync($"/api/skip/item/{new string('a', 64)}/intro", Json("""{"a":0,"b":86400000}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.DeleteAsync("/api/skip/item/x/nope")).StatusCode);
    }

    [Fact]
    public async Task Prefs_are_per_user_and_validated()
    {
        var alice = _app.As("tok-alice");
        var bob = _app.As("tok-bob");
        Assert.Equal(HttpStatusCode.NoContent, (await alice.PutAsync("/api/prefs/library/lib1", Json("""{"audio":"jpn","subtitles":"eng"}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await bob.PutAsync("/api/prefs/library/lib1", Json("""{"audio":"","subtitles":"off"}"""))).StatusCode);

        var a = (await Body(await alice.GetAsync("/api/prefs"))).GetProperty("libraries").GetProperty("lib1");
        Assert.Equal("jpn", a.GetProperty("audio").GetString());
        Assert.Equal("eng", a.GetProperty("subtitles").GetString());
        var b = (await Body(await bob.GetAsync("/api/prefs"))).GetProperty("libraries").GetProperty("lib1");
        Assert.Equal("", b.GetProperty("audio").GetString());
        Assert.Equal("off", b.GetProperty("subtitles").GetString());

        // Overwrite keeps a single row.
        await alice.PutAsync("/api/prefs/library/lib1", Json("""{"audio":"spa","subtitles":""}"""));
        var libs = (await Body(await alice.GetAsync("/api/prefs"))).GetProperty("libraries");
        Assert.Single(libs.EnumerateObject());
        Assert.Equal("spa", libs.GetProperty("lib1").GetProperty("audio").GetString());

        foreach (var bad in new[] { """{"audio":"J","subtitles":""}""", """{"audio":"JPN","subtitles":""}""", """{"audio":"jpn123","subtitles":""}""",
                     """{"audio":"abcdefghi","subtitles":""}""", """{"audio":"jpn"}""", """{"audio":"jpn","subtitles":"e n"}""" })
            Assert.Equal(HttpStatusCode.BadRequest, (await alice.PutAsync("/api/prefs/library/lib1", Json(bad))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await alice.PutAsync("/api/prefs/library/bad_id", Json("""{"audio":"","subtitles":""}"""))).StatusCode);
    }

    [Fact]
    public async Task Unknown_api_path_is_404_json()
    {
        var res = await _app.As("tok-alice").GetAsync("/api/nope/at/all");
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal("not found", (await Body(res)).GetProperty("error").GetString());
    }

    [Fact]
    public async Task Without_web_dir_root_returns_notice()
    {
        var res = await _app.As(null).GetAsync("/");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Contains("no web client", await res.Content.ReadAsStringAsync());
    }
}

public class StaticTests : IDisposable
{
    private readonly TerminalApp _app = new(withWeb: true);
    public void Dispose() => _app.Dispose();

    [Fact]
    public async Task Serves_index_and_falls_back_for_spa_routes()
    {
        var c = _app.As(null);
        foreach (var path in new[] { "/", "/index.html", "/library/abc/season/3" })
        {
            var res = await c.GetAsync(path);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Contains("terminal-index", await res.Content.ReadAsStringAsync());
            Assert.Contains("no-cache", res.Headers.CacheControl?.ToString());
        }
    }

    [Fact]
    public async Task Hashed_assets_are_immutable_and_missing_assets_404()
    {
        var c = _app.As(null);
        var res = await c.GetAsync("/assets/app-abc123.js");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("public, max-age=31536000, immutable", res.Headers.CacheControl?.ToString());
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync("/assets/missing.js")).StatusCode);
    }

    [Fact]
    public async Task Tv_bundle_is_served_revalidated_with_cors_for_file_origin()
    {
        var c = _app.As(null);
        foreach (var path in new[] { "/tv/manifest.json", "/tv/app.js" })
        {
            var req = new HttpRequestMessage(HttpMethod.Get, path);
            req.Headers.Add("Origin", "null"); // a Tizen app runs from file://
            var res = await c.SendAsync(req);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal("no-cache", res.Headers.CacheControl?.ToString());
            Assert.Equal("*", res.Headers.GetValues("Access-Control-Allow-Origin").Single());
        }
        var manifest = await c.GetAsync("/tv/manifest.json");
        Assert.Equal("application/json", manifest.Content.Headers.ContentType?.MediaType);
        Assert.Contains("\"shellMin\"", await manifest.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Missing_tv_files_404_instead_of_index()
    {
        var res = await _app.As(null).GetAsync("/tv/missing.json");
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.DoesNotContain("terminal-index", await res.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Api_404_does_not_fall_back_to_index()
    {
        var res = await _app.As(null).GetAsync("/api/unknown");
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.DoesNotContain("terminal-index", await res.Content.ReadAsStringAsync());
    }
}
