using System.Net;
using System.Text;
using System.Text.Json;
using Terminal.Server;

namespace Terminal.Server.Tests;

public class DismissedStoreTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("terminal-dismissed-").FullName;
    private readonly Store _store;

    public DismissedStoreTests() => _store = new Store(_dir);

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(_dir, true); } catch { }
    }

    private static DismissedEntry E(string kind, int id, string reason = "watched", string at = "2026-01-01T00:00:00Z") =>
        new(kind, id, reason, "T" + id, 2020, null, false, at);

    [Fact]
    public void Upsert_changes_reason_and_time()
    {
        _store.AddDismissed("u1", E("movie", 1, "watched", "2026-01-01T00:00:00Z"));
        _store.AddDismissed("u1", E("movie", 1, "not_interested", "2026-02-01T00:00:00Z") with { Title = "New", PosterUrl = "https://x/p.jpg", Anime = true, Year = null });
        var list = _store.GetDismissed("u1");
        var e = Assert.Single(list);
        Assert.Equal("not_interested", e.Reason);
        Assert.Equal("New", e.Title);
        Assert.Equal("https://x/p.jpg", e.PosterUrl);
        Assert.True(e.Anime);
        Assert.Null(e.Year);
        Assert.Equal("2026-02-01T00:00:00Z", e.At);
    }

    [Fact]
    public void Kinds_are_separate_users_are_isolated_and_delete_works()
    {
        _store.AddDismissed("u1", E("movie", 5));
        _store.AddDismissed("u1", E("series", 5));
        _store.AddDismissed("u2", E("movie", 9));
        Assert.Equal([("movie", 5), ("series", 5)], _store.DismissedKeys("u1").OrderBy(k => k.Kind).ToArray());
        Assert.Equal([("movie", 9)], _store.DismissedKeys("u2").ToArray());
        Assert.Empty(_store.GetDismissed("nobody"));

        _store.RemoveDismissed("u2", "movie", 5); // not theirs: no effect on u1
        _store.RemoveDismissed("u1", "movie", 5);
        Assert.Equal([("series", 5)], _store.DismissedKeys("u1").ToArray());
        Assert.Single(_store.GetDismissed("u2"));
    }

    [Fact]
    public void Newest_first()
    {
        _store.AddDismissed("u1", E("movie", 1, at: "2026-01-01T00:00:00Z"));
        _store.AddDismissed("u1", E("movie", 2, at: "2026-03-01T00:00:00Z"));
        _store.AddDismissed("u1", E("series", 3, at: "2026-02-01T00:00:00Z"));
        Assert.Equal([2, 3, 1], _store.GetDismissed("u1").Select(e => e.TmdbId));
    }

    [Fact]
    public void WithoutDismissed_matches_kind_and_id()
    {
        var items = new List<DiscoverItem>
        {
            new("movie", "A", null, null, null, 1, null, "none"),
            new("series", "B", null, null, null, 1, null, "none"),
            new("series", "C", null, null, null, null, 7, "none"),
        };
        var left = DiscoverMap.WithoutDismissed(items, [("movie", 1)]);
        Assert.Equal(["B", "C"], left.Select(i => i.Title));
        Assert.Equal(3, DiscoverMap.WithoutDismissed(items, []).Count);
    }
}

public class DismissedApiTests : IDisposable
{
    private const string Radarr = "http://radarr.test";
    private const string Sonarr = "http://sonarr.test";
    private const string V3Key = "0123456789abcdef0123456789abcdef";

    private readonly TerminalApp _app = new(settings: new()
    {
        ["RADARR_URL"] = Radarr, ["RADARR_API_KEY"] = "radarr-key",
        ["SONARR_URL"] = Sonarr, ["SONARR_API_KEY"] = "sonarr-key",
        ["TMDB_API_KEY"] = V3Key,
    });

    public void Dispose() => _app.Dispose();

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;

    private const string Ok = """{"kind":"movie","tmdbId":438631,"reason":"watched","title":"Dune","year":2021,"posterUrl":"http://image.tmdb.org/p.jpg","anime":false}""";

    [Fact]
    public async Task Non_admin_can_dismiss_list_and_restore_and_others_see_nothing()
    {
        var alice = _app.As("tok-alice");
        Assert.Equal(HttpStatusCode.NoContent, (await alice.PutAsync("/api/discover/dismissed", Json(Ok))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await alice.PutAsync("/api/discover/dismissed", Json(Ok.Replace("watched", "not_interested")))).StatusCode);
        var list = (await Body(await alice.GetAsync("/api/discover/dismissed"))).EnumerateArray().ToList();
        var e = Assert.Single(list);
        Assert.Equal("not_interested", e.GetProperty("reason").GetString());
        Assert.Equal("https://image.tmdb.org/p.jpg", e.GetProperty("posterUrl").GetString());
        Assert.EndsWith("Z", e.GetProperty("at").GetString());

        Assert.Empty((await Body(await _app.As("tok-bob").GetAsync("/api/discover/dismissed"))).EnumerateArray());
        Assert.Equal(HttpStatusCode.NoContent, (await alice.DeleteAsync("/api/discover/dismissed/movie/438631")).StatusCode);
        Assert.Empty((await Body(await alice.GetAsync("/api/discover/dismissed"))).EnumerateArray());
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.As(null).GetAsync("/api/discover/dismissed")).StatusCode);
    }

    [Theory]
    [InlineData("""{"kind":"anime","tmdbId":1,"reason":"watched","title":"x"}""")]
    [InlineData("""{"tmdbId":1,"reason":"watched","title":"x"}""")]
    [InlineData("""{"kind":"movie","tmdbId":0,"reason":"watched","title":"x"}""")]
    [InlineData("""{"kind":"movie","tmdbId":100000001,"reason":"watched","title":"x"}""")]
    [InlineData("""{"kind":"movie","reason":"watched","title":"x"}""")]
    [InlineData("""{"kind":"movie","tmdbId":1,"reason":"later","title":"x"}""")]
    [InlineData("""{"kind":"movie","tmdbId":1,"reason":"watched","title":"  "}""")]
    [InlineData("""{"kind":"movie","tmdbId":1,"reason":"watched","title":"a\u0007b"}""")]
    [InlineData("""{"kind":"movie","tmdbId":1,"reason":"watched","title":"x","year":1799}""")]
    [InlineData("""{"kind":"movie","tmdbId":1,"reason":"watched","title":"x","year":2201}""")]
    [InlineData("not json")]
    public async Task Invalid_bodies_are_400(string body)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").PutAsync("/api/discover/dismissed", Json(body))).StatusCode);
    }

    [Fact]
    public async Task Long_title_is_400_and_long_or_junk_poster_is_stored_null()
    {
        var alice = _app.As("tok-alice");
        Assert.Equal(HttpStatusCode.BadRequest, (await alice.PutAsync("/api/discover/dismissed",
            Json($$"""{"kind":"movie","tmdbId":1,"reason":"watched","title":"{{new string('x', 301)}}"}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await alice.PutAsync("/api/discover/dismissed",
            Json($$"""{"kind":"movie","tmdbId":1,"reason":"watched","title":"{{new string('x', 300)}}","posterUrl":"https://a/{{new string('p', 500)}}"}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await alice.PutAsync("/api/discover/dismissed",
            Json("""{"kind":"series","tmdbId":2,"reason":"watched","title":"y","posterUrl":"javascript:alert(1)"}"""))).StatusCode);
        var list = (await Body(await alice.GetAsync("/api/discover/dismissed"))).EnumerateArray().ToList();
        Assert.Equal(2, list.Count);
        Assert.All(list, e => Assert.Equal(JsonValueKind.Null, e.GetProperty("posterUrl").ValueKind));
    }

    [Theory]
    [InlineData("/api/discover/dismissed/anime/1")]
    [InlineData("/api/discover/dismissed/movie/0")]
    [InlineData("/api/discover/dismissed/movie/100000001")]
    public async Task Invalid_delete_is_400(string url)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").DeleteAsync(url)).StatusCode);
    }

    [Fact]
    public async Task Trending_drops_only_the_callers_dismissed_titles()
    {
        _app.Upstream.Get(RequestService.TmdbBase + "/trending/movie/week?page=1&api_key=" + V3Key, """
            {"page":1,"results":[{"id":438631,"title":"Dune","release_date":"2021-09-15"},{"id":5,"title":"New","release_date":"2026-11-01"}]}
            """);
        _app.Upstream.Get(Radarr + "/api/v3/movie", "[]");
        var a1 = _app.As("tok-admin");
        Assert.Equal(HttpStatusCode.NoContent, (await a1.PutAsync("/api/discover/dismissed", Json(Ok))).StatusCode);

        async Task<List<int>> Ids(HttpClient c) =>
            (await Body(await c.GetAsync("/api/discover/trending?kind=movie"))).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("tmdbId").GetInt32()).ToList();

        Assert.Equal([5], await Ids(a1));
        Assert.Equal([438631, 5], await Ids(_app.As("tok-admin2")));
        Assert.Single(_app.Upstream.CallsTo(HttpMethod.Get, RequestService.TmdbBase + "/trending")); // global cache kept (provider lookups are separate calls)

        Assert.Equal(HttpStatusCode.NoContent, (await a1.DeleteAsync("/api/discover/dismissed/movie/438631")).StatusCode);
        Assert.Equal([438631, 5], await Ids(a1));
    }
}
