using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Terminal.Server;

namespace Terminal.Server.Tests;

/// <summary>New endpoints with no upstream configured: capabilities off, settings, hidden, keep, permissions.</summary>
public class FeatureApiTests : IDisposable
{
    private readonly TerminalApp _app = new();
    public void Dispose() => _app.Dispose();

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;

    [Fact]
    public async Task Capabilities_are_off_without_config_and_report_admin()
    {
        var caps = await Body(await _app.As("tok-alice").GetAsync("/api/capabilities"));
        foreach (var k in new[] { "delete", "trailers", "recaps", "autoRemove", "isAdmin", "letterboxd" })
            Assert.False(caps.GetProperty(k).GetBoolean(), k);
        Assert.True((await Body(await _app.As("tok-admin").GetAsync("/api/capabilities"))).GetProperty("isAdmin").GetBoolean());
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.As(null).GetAsync("/api/capabilities")).StatusCode);
    }

    [Fact]
    public async Task Settings_defaults_admin_write_and_validation()
    {
        var s = await Body(await _app.As("tok-alice").GetAsync("/api/settings"));
        Assert.False(s.GetProperty("autoRemoveEnabled").GetBoolean());
        Assert.Equal(7, s.GetProperty("autoRemoveDays").GetInt32());
        Assert.Equal(JsonValueKind.Null, s.GetProperty("ownerUserId").ValueKind);
        Assert.Equal("1080", s.GetProperty("trailerQuality").GetString());

        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").PutAsync("/api/settings", Json("""{"autoRemoveDays":3}"""))).StatusCode);
        var admin = _app.As("tok-admin");
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsync("/api/settings", Json("""{"autoRemoveDays":400}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsync("/api/settings", Json("not json"))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsync("/api/settings", Json("""{"autoRemoveDays":3,"ownerUserId":"owner1"}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsync("/api/settings", Json("""{"trailerQuality":"low"}"""))).StatusCode);

        s = await Body(await _app.As("tok-bob").GetAsync("/api/settings"));
        Assert.Equal(3, s.GetProperty("autoRemoveDays").GetInt32());
        Assert.Equal("owner1", s.GetProperty("ownerUserId").GetString());
        Assert.Equal("low", s.GetProperty("trailerQuality").GetString());
        Assert.False(s.GetProperty("autoRemoveEnabled").GetBoolean());
    }

    [Fact]
    public async Task Hidden_is_per_user()
    {
        var alice = _app.As("tok-alice");
        Assert.Equal(HttpStatusCode.NoContent, (await alice.PutAsync("/api/hidden/ep-1", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await alice.PutAsync("/api/hidden/series-9", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await alice.PutAsync("/api/hidden/ep-1", null)).StatusCode); // idempotent

        var list = (await Body(await alice.GetAsync("/api/hidden"))).EnumerateArray().ToList();
        Assert.Equal(["ep-1", "series-9"], list.Select(e => e.GetProperty("itemId").GetString()).Order());
        var at = DateTimeOffset.Parse(list[0].GetProperty("hiddenAt").GetString()!);
        Assert.InRange(at, DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow.AddMinutes(1));
        Assert.EndsWith("Z", list[0].GetProperty("hiddenAt").GetString());

        Assert.Empty((await Body(await _app.As("tok-bob").GetAsync("/api/hidden"))).EnumerateArray());
        Assert.Equal(HttpStatusCode.NoContent, (await alice.DeleteAsync("/api/hidden/ep-1")).StatusCode);
        Assert.Single((await Body(await alice.GetAsync("/api/hidden"))).EnumerateArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await alice.PutAsync("/api/hidden/bad_id", null)).StatusCode);
    }

    [Fact]
    public async Task Keep_is_global()
    {
        Assert.Equal(HttpStatusCode.NoContent, (await _app.As("tok-alice").PutAsync("/api/keep/series-1", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _app.As("tok-bob").PutAsync("/api/keep/movie-2", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _app.As("tok-bob").PutAsync("/api/keep/movie-2", null)).StatusCode);
        var keep = (await Body(await _app.As("tok-admin").GetAsync("/api/keep"))).EnumerateArray().Select(e => e.GetString()).ToList();
        Assert.Equal(["series-1", "movie-2"], keep);
        Assert.Equal(HttpStatusCode.NoContent, (await _app.As("tok-alice").DeleteAsync("/api/keep/movie-2")).StatusCode);
        Assert.Equal(["series-1"], (await Body(await _app.As("tok-alice").GetAsync("/api/keep"))).EnumerateArray().Select(e => e.GetString()));
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").DeleteAsync("/api/keep/no%20way")).StatusCode);
    }

    [Fact]
    public async Task Admin_routes_are_403_for_users_and_501_when_unconfigured()
    {
        var alice = _app.As("tok-alice");
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.PostAsync("/api/delete/item1?scope=item", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.GetAsync("/api/removals/pending")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.GetAsync("/api/removals/log")).StatusCode);

        var admin = _app.As("tok-admin");
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.PostAsync("/api/delete/item1?scope=item", null)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync("/api/delete/item1?scope=everything", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/removals/pending")).StatusCode);
        Assert.Empty((await Body(await admin.GetAsync("/api/removals/log"))).EnumerateArray());
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/recap/series1")).StatusCode);
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/yt/stream/dQw4w9WgXcQ")).StatusCode);
        Assert.Empty(_app.Upstream.Calls);
    }

    [Fact]
    public async Task Cors_allows_post()
    {
        var req = new HttpRequestMessage(HttpMethod.Options, "/api/delete/x");
        req.Headers.Add("Origin", "http://tv.local");
        req.Headers.Add("Access-Control-Request-Method", "POST");
        req.Headers.Add("Access-Control-Request-Headers", "x-terminal-token");
        var res = await _app.As(null).SendAsync(req);
        Assert.True(res.IsSuccessStatusCode);
        Assert.Contains("POST", res.Headers.GetValues("Access-Control-Allow-Methods").Single());
    }
}

/// <summary>Everything configured, all upstreams faked by <see cref="FakeHttp"/>.</summary>
public class UpstreamFeatureTests : IDisposable
{
    private const string Jf = "http://jf.test:8096";
    private const string Radarr = "http://radarr.test";
    private const string Sonarr = "http://sonarr.test";
    private const string Yt = "http://yt.test";

    private readonly TerminalApp _app = new(settings: new()
    {
        ["JELLYFIN_API_KEY"] = "jf-key",
        ["RADARR_URL"] = Radarr + "/", ["RADARR_API_KEY"] = "radarr-key",
        ["SONARR_URL"] = Sonarr, ["SONARR_API_KEY"] = "sonarr-key",
        ["YT_RESOLVER_URL"] = Yt, ["YT_RESOLVER_TOKEN"] = "yt-secret",
    });

    private FakeHttp Up => _app.Upstream;
    public void Dispose() => _app.Dispose();

    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;

    public UpstreamFeatureTests()
    {
        Up.Status(HttpMethod.Post, Jf + "/Library/Refresh", HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Library_scan_is_admin_only()
    {
        var alice = _app.As("tok-alice");
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.PostAsync("/api/library/refresh", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.GetAsync("/api/library/refresh")).StatusCode);
        Assert.Empty(Up.Calls);
    }

    [Fact]
    public async Task Library_scan_start_calls_jellyfin_with_the_api_key()
    {
        var res = await _app.As("tok-admin").PostAsync("/api/library/refresh", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Body(res);
        Assert.True(body.GetProperty("running").GetBoolean());
        Assert.Equal(0, body.GetProperty("progress").GetInt32());
        Assert.Equal("MediaBrowser Token=\"jf-key\"", Assert.Single(Up.CallsTo(HttpMethod.Post, Jf + "/Library/Refresh")).Auth);
    }

    [Fact]
    public async Task Library_scan_start_is_502_when_jellyfin_refuses()
    {
        Up.Status(HttpMethod.Post, Jf + "/Library/Refresh", HttpStatusCode.InternalServerError);
        var res = await _app.As("tok-admin").PostAsync("/api/library/refresh", null);
        Assert.Equal(HttpStatusCode.BadGateway, res.StatusCode);
        Assert.Equal("Jellyfin did not start the scan", (await Body(res)).GetProperty("error").GetString());
    }

    [Theory]
    [InlineData("Running", "42.6", true, 43)]
    [InlineData("Cancelling", "10", true, 10)]
    [InlineData("Idle", "null", false, null)]
    public async Task Library_scan_status_maps_the_task(string state, string pct, bool running, int? progress)
    {
        Up.Get(Jf + "/ScheduledTasks?isHidden=false", $$"""
            [{"Key":"Other","State":"Running","CurrentProgressPercentage":5},
             {"Name":"Scan media library","State":"{{state}}","CurrentProgressPercentage":{{pct}},"Key":"RefreshLibrary","Id":"x"}]
            """);
        var body = await Body(await _app.As("tok-admin").GetAsync("/api/library/refresh"));
        Assert.Equal(running, body.GetProperty("running").GetBoolean());
        var p = body.GetProperty("progress");
        if (progress is null) Assert.Equal(JsonValueKind.Null, p.ValueKind); else Assert.Equal(progress, p.GetInt32());
        Assert.Equal("MediaBrowser Token=\"jf-key\"", Up.CallsTo(HttpMethod.Get, Jf + "/ScheduledTasks").Single().Auth);
    }

    [Fact]
    public async Task Library_scan_status_without_the_task_is_idle()
    {
        Up.Get(Jf + "/ScheduledTasks?isHidden=false", """[{"Key":"Other","State":"Running"}]""");
        var body = await Body(await _app.As("tok-admin").GetAsync("/api/library/refresh"));
        Assert.False(body.GetProperty("running").GetBoolean());
        Assert.Equal(JsonValueKind.Null, body.GetProperty("progress").ValueKind);
    }

    [Fact]
    public async Task Library_scan_status_is_502_when_jellyfin_fails()
    {
        Up.Json(HttpMethod.Get, Jf + "/ScheduledTasks?isHidden=false", "{}", HttpStatusCode.InternalServerError);
        Assert.Equal(HttpStatusCode.BadGateway, (await _app.As("tok-admin").GetAsync("/api/library/refresh")).StatusCode);
    }

    private void Movie() =>
        Up.Get(Jf + "/Items/mov1?userId=admin&fields=ProviderIds,Path", """{"Id":"mov1","Name":"Heat","Type":"Movie","ProviderIds":{"Tmdb":"949","Imdb":"tt0113277"}}""");

    private void ShowInJellyfin(string userId = "admin")
    {
        Up.Get($"{Jf}/Items/ser1?userId={userId}&fields=ProviderIds,Path", """{"Id":"ser1","Name":"Frieren","Type":"Series","ProviderIds":{"Tvdb":"424536"}}""");
        Up.Get($"{Jf}/Items/ep2?userId={userId}&fields=ProviderIds,Path",
            """{"Id":"ep2","Name":"Two","Type":"Episode","SeriesId":"ser1","SeriesName":"Frieren","ParentIndexNumber":1,"IndexNumber":2}""");
        Up.Get(Sonarr + "/api/v3/series?tvdbId=424536", """[{"id":5,"title":"Frieren","tvdbId":424536}]""");
        Up.Get(Sonarr + "/api/v3/episode?seriesId=5", """
            [{"id":51,"seasonNumber":1,"episodeNumber":1,"episodeFileId":501,"hasFile":true},
             {"id":52,"seasonNumber":1,"episodeNumber":2,"episodeFileId":502,"hasFile":true},
             {"id":53,"seasonNumber":1,"episodeNumber":3,"episodeFileId":0,"hasFile":false},
             {"id":61,"seasonNumber":2,"episodeNumber":1,"episodeFileId":601,"hasFile":true}]
            """);
        Up.Status(HttpMethod.Delete, Sonarr + "/api/v3/episodefile/*", HttpStatusCode.OK);
        Up.Status(HttpMethod.Put, Sonarr + "/api/v3/episode/monitor", HttpStatusCode.Accepted);
    }

    [Fact]
    public async Task Capabilities_all_on()
    {
        var caps = await Body(await _app.As("tok-alice").GetAsync("/api/capabilities"));
        foreach (var k in new[] { "delete", "trailers", "recaps", "autoRemove", "letterboxd" }) Assert.True(caps.GetProperty(k).GetBoolean(), k);
    }

    [Fact]
    public async Task Delete_movie_goes_through_radarr_with_exclusion_and_refreshes_jellyfin()
    {
        Movie();
        Up.Get(Radarr + "/api/v3/movie?tmdbId=949", """[{"id":12,"title":"Heat","tmdbId":949,"imdbId":"tt0113277","hasFile":true}]""");
        Up.Status(HttpMethod.Delete, Radarr + "/api/v3/movie/12?deleteFiles=true&addImportExclusion=true", HttpStatusCode.OK);

        var res = await _app.As("tok-admin").PostAsync("/api/delete/mov1?scope=item", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Body(res);
        Assert.Equal(1, body.GetProperty("deleted").GetInt32());
        Assert.Contains("Heat", body.GetProperty("message").GetString());

        var del = Assert.Single(Up.CallsTo(HttpMethod.Delete, Radarr));
        Assert.Equal("radarr-key", del.ApiKey);
        Assert.Equal("MediaBrowser Token=\"tok-admin\"", Up.CallsTo(HttpMethod.Get, Jf + "/Items/mov1").Single().Auth);
        Assert.Equal("MediaBrowser Token=\"jf-key\"", Assert.Single(Up.CallsTo(HttpMethod.Post, Jf + "/Library/Refresh")).Auth);

        var log = (await Body(await _app.As("tok-admin").GetAsync("/api/removals/log"))).EnumerateArray().Single();
        Assert.Equal("mov1", log.GetProperty("itemId").GetString());
        Assert.Equal("Heat", log.GetProperty("title").GetString());
        Assert.Equal("movie", log.GetProperty("kind").GetString());
        Assert.Equal("manual", log.GetProperty("reason").GetString());
        Assert.Equal("admin", log.GetProperty("by").GetString());
    }

    [Fact]
    public async Task Movie_not_in_radarr_is_404_and_imdb_fallback_is_tried()
    {
        Movie();
        Up.Get(Radarr + "/api/v3/movie?tmdbId=949", "[]");
        Up.Get(Radarr + "/api/v3/movie", """[{"id":3,"title":"Other","tmdbId":1,"imdbId":"tt1"}]""");
        var res = await _app.As("tok-admin").PostAsync("/api/delete/mov1?scope=item", null);
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal("Heat is not in Radarr, so Terminal cannot delete it. Import it in Radarr (Library Import) or delete its folder by hand.", (await Body(res)).GetProperty("error").GetString());
        Assert.Single(Up.CallsTo(HttpMethod.Get, Radarr), c => c.Url == Radarr + "/api/v3/movie");
        Assert.Empty(Up.CallsTo(HttpMethod.Delete, Radarr));
        Assert.Empty(Up.CallsTo(HttpMethod.Post, Jf + "/Library/Refresh"));
    }

    [Fact]
    public async Task Missing_jellyfin_item_is_404()
    {
        Up.Status(HttpMethod.Get, Jf + "/Items/*", HttpStatusCode.NotFound);
        Assert.Equal(HttpStatusCode.NotFound, (await _app.As("tok-admin").PostAsync("/api/delete/nope?scope=item", null)).StatusCode);
    }

    [Fact]
    public async Task Delete_episode_removes_its_file_and_unmonitors_it()
    {
        ShowInJellyfin();
        var res = await _app.As("tok-admin").PostAsync("/api/delete/ep2?scope=item", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(1, (await Body(res)).GetProperty("deleted").GetInt32());
        Assert.Equal([Sonarr + "/api/v3/episodefile/502"], Up.CallsTo(HttpMethod.Delete, Sonarr).Select(c => c.Url));
        var put = Assert.Single(Up.CallsTo(HttpMethod.Put, Sonarr));
        Assert.Equal("""{"episodeIds":[52],"monitored":false}""", put.Body);
        Assert.Equal("sonarr-key", put.ApiKey);
    }

    [Fact]
    public async Task Delete_season_from_an_episode_covers_the_whole_season()
    {
        ShowInJellyfin();
        var res = await _app.As("tok-admin").PostAsync("/api/delete/ep2?scope=season", null);
        Assert.Equal(2, (await Body(res)).GetProperty("deleted").GetInt32());
        Assert.Equal([Sonarr + "/api/v3/episodefile/501", Sonarr + "/api/v3/episodefile/502"], Up.CallsTo(HttpMethod.Delete, Sonarr).Select(c => c.Url));
        Assert.Equal("""{"episodeIds":[51,52,53],"monitored":false}""", Up.CallsTo(HttpMethod.Put, Sonarr).Single().Body);
        Assert.Equal("season", (await Body(await _app.As("tok-admin").GetAsync("/api/removals/log")))[0].GetProperty("kind").GetString());
    }

    [Fact]
    public async Task Delete_watched_only_touches_what_the_caller_played()
    {
        ShowInJellyfin();
        Up.Get(Jf + "/Items?userId=admin&parentId=ser1&recursive=true&includeItemTypes=Episode&isPlayed=true&enableImages=false",
            """{"Items":[{"Id":"e1","Type":"Episode","ParentIndexNumber":1,"IndexNumber":1},{"Id":"e21","Type":"Episode","ParentIndexNumber":2,"IndexNumber":1}]}""");
        var res = await _app.As("tok-admin").PostAsync("/api/delete/ser1?scope=watched", null);
        Assert.Equal(2, (await Body(res)).GetProperty("deleted").GetInt32());
        Assert.Equal([Sonarr + "/api/v3/episodefile/501", Sonarr + "/api/v3/episodefile/601"], Up.CallsTo(HttpMethod.Delete, Sonarr).Select(c => c.Url));
        Assert.Equal("""{"episodeIds":[51,61],"monitored":false}""", Up.CallsTo(HttpMethod.Put, Sonarr).Single().Body);
    }

    [Fact]
    public async Task Delete_series_uses_import_list_exclusion()
    {
        ShowInJellyfin();
        Up.Status(HttpMethod.Delete, Sonarr + "/api/v3/series/5?deleteFiles=true&addImportListExclusion=true", HttpStatusCode.OK);
        var res = await _app.As("tok-admin").PostAsync("/api/delete/ep2?scope=series", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal([Sonarr + "/api/v3/series/5?deleteFiles=true&addImportListExclusion=true"], Up.CallsTo(HttpMethod.Delete, Sonarr).Select(c => c.Url));
    }

    [Fact]
    public async Task Series_found_by_list_scan_when_tvdb_filter_misses()
    {
        Up.Get(Jf + "/Items/ser2?userId=admin&fields=ProviderIds,Path", """{"Id":"ser2","Name":"X","Type":"Series","ProviderIds":{"Imdb":"tt99"}}""");
        Up.Get(Sonarr + "/api/v3/series", """[{"id":9,"title":"X","tvdbId":1,"imdbId":"tt99"}]""");
        Up.Status(HttpMethod.Delete, Sonarr + "/api/v3/series/9?deleteFiles=true&addImportListExclusion=true", HttpStatusCode.OK);
        Assert.Equal(HttpStatusCode.OK, (await _app.As("tok-admin").PostAsync("/api/delete/ser2?scope=series", null)).StatusCode);
    }

    // Jellyfin and Sonarr see the same disk under different roots (/media/tv vs /data/TV); when the ids do not match
    // (Jellyfin identified the show differently), the series folder name still finds it.
    [Fact]
    public async Task Series_found_by_folder_name_when_no_id_matches()
    {
        Up.Get(Jf + "/Items/ser3?userId=admin&fields=ProviderIds,Path",
            """{"Id":"ser3","Name":"Tengoku Daimakyo","Type":"Series","Path":"/media/tv/Heavenly Delusion","ProviderIds":{"Tvdb":"1"}}""");
        Up.Get(Sonarr + "/api/v3/series?tvdbId=1", "[]");
        Up.Get(Sonarr + "/api/v3/series", """[{"id":4,"title":"Other","tvdbId":2,"path":"/data/TV/Other"},{"id":9,"title":"Heavenly Delusion","tvdbId":426165,"path":"/data/TV/Heavenly Delusion"}]""");
        Up.Status(HttpMethod.Delete, Sonarr + "/api/v3/series/9?deleteFiles=true&addImportListExclusion=true", HttpStatusCode.OK);
        var res = await _app.As("tok-admin").PostAsync("/api/delete/ser3?scope=series", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal([Sonarr + "/api/v3/series/9?deleteFiles=true&addImportListExclusion=true"], Up.CallsTo(HttpMethod.Delete, Sonarr).Select(c => c.Url));
    }

    [Fact]
    public async Task Series_not_in_sonarr_is_404_naming_the_show_and_deletes_nothing()
    {
        Up.Get(Jf + "/Items/ser4?userId=admin&fields=ProviderIds,Path",
            """{"Id":"ser4","Name":"Agatha All Along","Type":"Series","Path":"/media/tv/Agatha All Along","ProviderIds":{"Tvdb":"412429","Tmdb":"138501","Imdb":"tt15571732"}}""");
        Up.Get(Sonarr + "/api/v3/series?tvdbId=412429", "[]");
        Up.Get(Sonarr + "/api/v3/series", """[{"id":4,"title":"Other","tvdbId":2,"tmdbId":3,"imdbId":"tt2","path":"/data/TV/Other"}]""");
        var res = await _app.As("tok-admin").PostAsync("/api/delete/ser4?scope=series", null);
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal("Agatha All Along is not in Sonarr, so Terminal cannot delete it. Import it in Sonarr (Library Import) or delete its folder by hand.",
            (await Body(res)).GetProperty("error").GetString());
        Assert.Empty(Up.CallsTo(HttpMethod.Delete, Sonarr));
        Assert.Empty(Up.CallsTo(HttpMethod.Post, Jf + "/Library/Refresh"));
    }

    [Fact]
    public async Task Movie_found_by_its_file_when_ids_differ()
    {
        Up.Get(Jf + "/Items/mov5?userId=admin&fields=ProviderIds,Path",
            """{"Id":"mov5","Name":"Memories","Type":"Movie","Path":"/media/movies/Memories (1995)/Memories.mp4","ProviderIds":{"Tmdb":"42994"}}""");
        Up.Get(Radarr + "/api/v3/movie?tmdbId=42994", "[]");
        Up.Get(Radarr + "/api/v3/movie", """
            [{"id":3,"title":"Memories","tmdbId":1,"path":"/data/Movies/Memories (1995)","movieFile":{"path":"/data/Movies/Memories (1995)/Other.mp4"}},
             {"id":4,"title":"Memories","tmdbId":2,"path":"/data/Movies/Memories (1995)","movieFile":{"path":"/data/Movies/Memories (1995)/Memories.mp4"}}]
            """);
        Up.Status(HttpMethod.Delete, Radarr + "/api/v3/movie/4?deleteFiles=true&addImportExclusion=true", HttpStatusCode.OK);
        var res = await _app.As("tok-admin").PostAsync("/api/delete/mov5?scope=item", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal([Radarr + "/api/v3/movie/4?deleteFiles=true&addImportExclusion=true"], Up.CallsTo(HttpMethod.Delete, Radarr).Select(c => c.Url));
    }

    [Fact]
    public async Task Arr_down_is_502()
    {
        Movie();
        Up.On(HttpMethod.Get, Radarr + "/*", _ => throw new HttpRequestException("connection refused"));
        Assert.Equal(HttpStatusCode.BadGateway, (await _app.As("tok-admin").PostAsync("/api/delete/mov1", null)).StatusCode);
    }

    private void AutoRemoveWorld(DateTimeOffset now)
    {
        string Ago(double days) => "\"" + now.AddDays(-days).UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffffff") + "Z\"";
        Up.Get(Jf + "/Items?userId=owner1&recursive=true&includeItemTypes=Movie,Episode&isPlayed=true&fields=ProviderIds,ParentId,Path&enableUserData=true&enableImages=false",
            $$"""
            {"Items":[
              {"Id":"mov1","Name":"Heat","Type":"Movie","ProviderIds":{"Tmdb":"949"},"UserData":{"Played":true,"LastPlayedDate":{{Ago(10)}} } },
              {"Id":"ep2","Name":"Two","Type":"Episode","SeriesId":"ser1","SeasonId":"sea1","SeriesName":"Frieren","ParentIndexNumber":1,"IndexNumber":2,"UserData":{"Played":true,"LastPlayedDate":{{Ago(9)}} } },
              {"Id":"ep1","Name":"One","Type":"Episode","SeriesId":"ser1","SeasonId":"sea1","SeriesName":"Frieren","ParentIndexNumber":1,"IndexNumber":1,"UserData":{"Played":true,"LastPlayedDate":{{Ago(8)}} } },
              {"Id":"ep3","Name":"Three","Type":"Episode","SeriesId":"ser1","SeasonId":"sea1","SeriesName":"Frieren","ParentIndexNumber":1,"IndexNumber":3,"UserData":{"Played":true,"LastPlayedDate":{{Ago(1)}} } },
              {"Id":"kept","Name":"K","Type":"Episode","SeriesId":"ser7","SeasonId":"sea7","SeriesName":"Kept Show","ParentIndexNumber":1,"IndexNumber":1,"UserData":{"Played":true,"LastPlayedDate":{{Ago(30)}} } }
            ]}
            """);
        Up.Get(Jf + "/Users", """[{"Id":"owner1","Name":"Owner"},{"Id":"guest","Name":"Guest"}]""");
        Up.Get(Jf + "/UserItems/Resume?userId=owner1&includeItemTypes=Movie,Episode&limit=1000&enableImages=false", """{"Items":[]}""");
        // Somebody else is rewatching episode 1: it must survive.
        Up.Get(Jf + "/UserItems/Resume?userId=guest&includeItemTypes=Movie,Episode&limit=1000&enableImages=false", """{"Items":[{"Id":"ep1"}]}""");
        // Jellyfin 400s GET /Items/{id} with the API key unless a userId is given: read as the owner.
        Up.Get(Jf + "/Items/ser1?userId=owner1&fields=ProviderIds,Path","""{"Id":"ser1","Name":"Frieren","Type":"Series","ProviderIds":{"Tvdb":"424536"}}""");
        Up.Get(Radarr + "/api/v3/movie?tmdbId=949", """[{"id":12,"title":"Heat","tmdbId":949}]""");
        Up.Status(HttpMethod.Delete, Radarr + "/api/v3/movie/12?deleteFiles=true&addImportExclusion=true", HttpStatusCode.OK);
    }

    private async Task Configure(string json)
    {
        var res = await _app.As("tok-admin").PutAsync("/api/settings", new StringContent(json, Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
    }

    [Fact]
    public async Task Pending_preview_matches_selection_rules()
    {
        Assert.Empty((await Body(await _app.As("tok-admin").GetAsync("/api/removals/pending"))).EnumerateArray()); // no owner yet
        Assert.Empty(Up.Calls);

        var now = DateTimeOffset.UtcNow;
        AutoRemoveWorld(now);
        ShowInJellyfin();
        await Configure("""{"ownerUserId":"owner1","autoRemoveDays":7}""");
        Assert.Equal(HttpStatusCode.NoContent, (await _app.As("tok-alice").PutAsync("/api/keep/sea7", null)).StatusCode);

        var pending = (await Body(await _app.As("tok-admin").GetAsync("/api/removals/pending"))).EnumerateArray().ToList();
        Assert.Equal(["kept", "mov1", "ep2", "ep3"], pending.Select(p => p.GetProperty("itemId").GetString()));
        Assert.True(pending[0].GetProperty("kept").GetBoolean());
        Assert.False(pending[1].GetProperty("kept").GetBoolean());
        Assert.Equal("movie", pending[1].GetProperty("kind").GetString());
        Assert.Equal("Frieren S01E02 Two", pending[2].GetProperty("title").GetString());
        var watched = DateTimeOffset.Parse(pending[3].GetProperty("watchedAt").GetString()!);
        var removeAt = DateTimeOffset.Parse(pending[3].GetProperty("removeAt").GetString()!);
        Assert.Equal(TimeSpan.FromDays(7), removeAt - watched);
        Assert.True(removeAt > now); // ep3 is upcoming, not due
        Assert.All(Up.CallsTo(HttpMethod.Get, Jf + "/Users"), c => Assert.Equal("MediaBrowser Token=\"jf-key\"", c.Auth));
        Assert.DoesNotContain(Up.Calls, c => c.Method != HttpMethod.Get);
    }

    [Fact]
    public async Task Auto_remove_does_nothing_until_enabled_then_removes_only_due_items()
    {
        var remover = _app.Services.GetRequiredService<AutoRemover>();
        AutoRemoveWorld(DateTimeOffset.UtcNow);
        ShowInJellyfin();
        await Configure("""{"ownerUserId":"owner1"}""");
        await _app.As("tok-alice").PutAsync("/api/keep/sea7", null);

        Assert.Equal(0, await remover.RunOnceAsync(CancellationToken.None)); // disabled by default
        Assert.Empty(Up.Calls);

        await Configure("""{"autoRemoveEnabled":true}""");
        Assert.Equal(2, await remover.RunOnceAsync(CancellationToken.None));
        Assert.Equal([Radarr + "/api/v3/movie/12?deleteFiles=true&addImportExclusion=true"], Up.CallsTo(HttpMethod.Delete, Radarr).Select(c => c.Url));
        Assert.Equal([Sonarr + "/api/v3/episodefile/502"], Up.CallsTo(HttpMethod.Delete, Sonarr).Select(c => c.Url)); // not ep1 (in progress), ep3 (fresh), kept
        Assert.Equal("""{"episodeIds":[52],"monitored":false}""", Up.CallsTo(HttpMethod.Put, Sonarr).Single().Body);
        Assert.Single(Up.CallsTo(HttpMethod.Post, Jf + "/Library/Refresh"));

        var log = (await Body(await _app.As("tok-admin").GetAsync("/api/removals/log"))).EnumerateArray().ToList();
        Assert.Equal(["ep2", "mov1"], log.Select(l => l.GetProperty("itemId").GetString()));
        Assert.All(log, l => Assert.Equal("auto", l.GetProperty("reason").GetString()));
        Assert.All(log, l => Assert.Equal("owner1", l.GetProperty("by").GetString()));
    }

    [Fact]
    public async Task Trailers_come_from_jellyfin_with_the_callers_token()
    {
        Up.Get(Jf + "/Items/mov1?userId=alice&fields=RemoteTrailers,LocalTrailerCount", """
            {"Id":"mov1","Type":"Movie","LocalTrailerCount":1,"RemoteTrailers":[
              {"Url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ","Name":"Trailer 1"},{"Url":"https://example.com/x.mp4","Name":"Nope"}]}
            """);
        var body = await Body(await _app.As("tok-alice").GetAsync("/api/trailers/mov1"));
        Assert.Equal(1, body.GetProperty("local").GetInt32());
        var remote = Assert.Single(body.GetProperty("remote").EnumerateArray());
        Assert.Equal("dQw4w9WgXcQ", remote.GetProperty("youtubeId").GetString());
        Assert.Equal("Trailer 1", remote.GetProperty("name").GetString());
        Assert.Equal("MediaBrowser Token=\"tok-alice\"", Up.Calls.Single().Auth);
    }

    [Fact]
    public async Task Recap_searches_series_and_season_and_filters()
    {
        Up.Get(Jf + "/Items/ser1?userId=alice", """{"Id":"ser1","Name":"Frieren","Type":"Series"}""");
        Up.Get(Yt + "/search?q=Frieren%20season%202%20recap&limit=8", """
            [{"id":"AAAAAAAAAA1","title":"Too long","channel":"c","durationSec":3600},
             {"id":"AAAAAAAAAA2","title":"Recap","channel":"Chan","durationSec":420}]
            """);
        var list = (await Body(await _app.As("tok-alice").GetAsync("/api/recap/ser1?season=2"))).EnumerateArray().ToList();
        var r = Assert.Single(list);
        Assert.Equal("AAAAAAAAAA2", r.GetProperty("youtubeId").GetString());
        Assert.Equal("Chan", r.GetProperty("channel").GetString());
        Assert.Equal(420, r.GetProperty("durationSec").GetInt32());
        Assert.Equal("yt-secret", Up.CallsTo(HttpMethod.Get, Yt).Single().ResolverToken);
    }

    [Fact]
    public async Task Yt_stream_is_proxied_with_range_and_query_token()
    {
        var payload = Encoding.ASCII.GetBytes("0123456789");
        Up.On(HttpMethod.Get, Yt + "/stream/dQw4w9WgXcQ?kind=video&q=low", _ =>
        {
            var res = new HttpResponseMessage(HttpStatusCode.PartialContent) { Content = new ByteArrayContent(payload) };
            res.Content.Headers.ContentType = new("video/mp4");
            res.Content.Headers.ContentRange = new(0, 9, 100);
            res.Headers.AcceptRanges.Add("bytes");
            return res;
        });
        var client = _app.As(null);
        var req = new HttpRequestMessage(HttpMethod.Get, "/api/yt/stream/dQw4w9WgXcQ?q=low&token=tok-alice");
        req.Headers.Range = new(0, 9);
        var got = await client.SendAsync(req);
        Assert.Equal(HttpStatusCode.PartialContent, got.StatusCode);
        Assert.Equal("video/mp4", got.Content.Headers.ContentType?.MediaType);
        Assert.Equal("bytes 0-9/100", got.Content.Headers.ContentRange?.ToString());
        Assert.Equal(payload, await got.Content.ReadAsByteArrayAsync());
        var call = Up.CallsTo(HttpMethod.Get, Yt).Single();
        Assert.Equal("bytes=0-9", call.Range);
        Assert.Equal("yt-secret", call.ResolverToken);

        // The query token works only on media routes, and a bad token is still refused.
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/hidden?token=tok-alice")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/yt/stream/dQw4w9WgXcQ?token=tok-bad")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/yt/stream/not-an-id?token=tok-alice")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/yt/stream/dQw4w9WgXcQ?q=4k&token=tok-alice")).StatusCode);
    }

    [Fact]
    public async Task Yt_stream_passes_the_resolver_reason_for_no_playable_version()
    {
        Up.On(HttpMethod.Get, Yt + "/stream/*", _ => new HttpResponseMessage((HttpStatusCode)422)
        {
            Content = new StringContent("""{"error":"this video has no version with H.264 video and AAC audio"}""", Encoding.UTF8, "application/json"),
        });
        var got = await _app.As("tok-alice").GetAsync("/api/yt/stream/dQw4w9WgXcQ?q=1080");
        Assert.Equal((HttpStatusCode)422, got.StatusCode);
        Assert.Equal("this video has no version with H.264 video and AAC audio", (await Body(got)).GetProperty("error").GetString());
    }

    [Fact]
    public async Task Yt_stream_defaults_to_the_trailer_quality_setting()
    {
        Up.On(HttpMethod.Get, Yt + "/stream/*", _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([1, 2, 3]) });
        var got = await _app.As("tok-alice").GetAsync("/api/yt/stream/dQw4w9WgXcQ");
        Assert.Equal(HttpStatusCode.OK, got.StatusCode);
        Assert.Equal(Yt + "/stream/dQw4w9WgXcQ?kind=video&q=1080", Up.Calls.Single().Url);
    }
}

public class TokenValidatorTests
{
    [Theory]
    [InlineData("""{"Id":"u1","Policy":{"IsAdministrator":true}}""", true)]
    [InlineData("""{"Id":"u1","Policy":{"IsAdministrator":false}}""", false)]
    [InlineData("""{"Id":"u1"}""", false)]
    public async Task Reads_admin_flag_and_caches(string me, bool admin)
    {
        var fake = new FakeHttp().Get("http://jf.test/Users/Me", me);
        var v = new JellyfinTokenValidator(new HttpClient(fake), "http://jf.test");
        Assert.Equal(new JellyfinUser("u1", admin), await v.ValidateAsync("tok", CancellationToken.None));
        Assert.Equal(new JellyfinUser("u1", admin), await v.ValidateAsync("tok", CancellationToken.None));
        Assert.Single(fake.Calls);
    }
}
