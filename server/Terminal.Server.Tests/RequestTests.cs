using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Terminal.Server;

namespace Terminal.Server.Tests;

public class DiscoverMapTests
{
    private static ArrMedia Movie(int id, bool hasFile) => new()
    {
        Id = id, Title = "Dune", Year = 2021, Overview = "Spice.", TmdbId = 438631, HasFile = hasFile,
        Images = [new ArrImage { CoverType = "fanart", RemoteUrl = "https://image.tmdb.org/t/p/original/fan.jpg" },
                  new ArrImage { CoverType = "poster", RemoteUrl = "https://image.tmdb.org/t/p/original/poster.jpg" }],
    };

    [Theory]
    [InlineData(0, false, "none")]
    [InlineData(7, false, "downloading")]
    [InlineData(7, true, "available")]
    public void Radarr_lookup_maps_with_state(int id, bool hasFile, string state)
    {
        var d = DiscoverMap.FromRadarr(Movie(id, hasFile));
        Assert.Equal(new DiscoverItem("movie", "Dune", 2021, "Spice.", "https://image.tmdb.org/t/p/w342/poster.jpg", 438631, null, state), d);
    }

    [Theory]
    [InlineData(0, 3, "none")]
    [InlineData(5, 0, "downloading")]
    [InlineData(5, 3, "available")]
    public void Sonarr_lookup_maps_with_state(int id, int files, string state)
    {
        var s = new ArrMedia
        {
            Id = id, Title = "Frieren", Year = 2023, TvdbId = 424536, Statistics = new ArrStatistics { EpisodeFileCount = files },
            Images = [new ArrImage { CoverType = "poster", RemoteUrl = "http://artworks.thetvdb.com/banners/p.jpg" }],
        };
        var d = DiscoverMap.FromSonarr(s);
        Assert.Equal("series", d.Kind);
        Assert.Equal(424536, d.TvdbId);
        Assert.Null(d.TmdbId);
        Assert.Null(d.Overview);
        Assert.Equal("https://artworks.thetvdb.com/banners/p.jpg", d.PosterUrl);
        Assert.Equal(state, d.State);
    }

    [Fact]
    public void Poster_falls_back_to_remote_poster_and_rejects_junk()
    {
        Assert.Equal("https://image.tmdb.org/t/p/w342/x.jpg", DiscoverMap.PosterUrl(null, "https://image.tmdb.org/t/p/original/x.jpg"));
        Assert.Null(DiscoverMap.PosterUrl([new ArrImage { CoverType = "poster", RemoteUrl = "/MediaCover/1/poster.jpg" }], null));
        Assert.Null(DiscoverMap.PosterUrl(null, "javascript:alert(1)"));
        Assert.Null(DiscoverMap.TmdbPoster(null));
        Assert.Equal("https://image.tmdb.org/t/p/w342/abc.jpg", DiscoverMap.TmdbPoster("/abc.jpg"));
    }

    [Fact]
    public void Tmdb_trending_maps_and_takes_state_from_the_library()
    {
        var library = new List<ArrMedia> { new() { Id = 1, TmdbId = 10, HasFile = true }, new() { Id = 2, TmdbId = 11 } };
        var a = DiscoverMap.FromTmdb(new TmdbItem { Id = 10, Title = "A", ReleaseDate = "2024-03-01", PosterPath = "/a.jpg" }, "movie", library);
        Assert.Equal(new DiscoverItem("movie", "A", 2024, null, "https://image.tmdb.org/t/p/w342/a.jpg", 10, null, "available"), a);
        Assert.Equal("downloading", DiscoverMap.FromTmdb(new TmdbItem { Id = 11, Title = "B" }, "movie", library).State);
        Assert.Equal("none", DiscoverMap.FromTmdb(new TmdbItem { Id = 12, Title = "C", ReleaseDate = "" }, "movie", library).State);

        var tvLib = new List<ArrMedia> { new() { Id = 3, TmdbId = 20, Statistics = new ArrStatistics { EpisodeFileCount = 0 } } };
        var tv = DiscoverMap.FromTmdb(new TmdbItem { Id = 20, Name = "Show", FirstAirDate = "2019-01-01" }, "series", tvLib);
        Assert.Equal(new DiscoverItem("series", "Show", 2019, null, null, 20, null, "downloading"), tv);
    }

    [Theory]
    [InlineData("0123456789abcdef0123456789ABCDEF", true)]
    [InlineData("eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIxMjMifQ.sig", false)]
    [InlineData("0123456789abcdef0123456789abcdeg", false)]
    public void Tmdb_key_kind(string key, bool v3) => Assert.Equal(v3, DiscoverMap.IsTmdbV3Key(key));

    private static List<ArrQualityProfile> Profiles(params (int Id, string Name)[] p) => p.Select(x => new ArrQualityProfile { Id = x.Id, Name = x.Name }).ToList();
    private static List<ArrRootFolder> Roots(params string[] p) => p.Select(x => new ArrRootFolder { Path = x }).ToList();

    [Fact]
    public void Profile_resolution_order()
    {
        var many = Profiles((1, "Any"), (4, "1080+"), (6, "4K"));
        Assert.Equal(6, DiscoverMap.ResolveProfile(6, many));          // saved and still there
        Assert.Equal(4, DiscoverMap.ResolveProfile(99, many));         // saved but gone: 1080+
        Assert.Equal(4, DiscoverMap.ResolveProfile(null, Profiles((1, "Any"), (4, " 1080+ ".ToUpperInvariant()))));
        Assert.Equal(3, DiscoverMap.ResolveProfile(null, Profiles((3, "Only"))));
        Assert.Null(DiscoverMap.ResolveProfile(null, Profiles((1, "Any"), (2, "HD"))));
        Assert.Null(DiscoverMap.ResolveProfile(5, []));
    }

    [Fact]
    public void Root_resolution_order()
    {
        var roots = Roots("/movies", "/kids/");
        Assert.Equal("/kids/", DiscoverMap.ResolveRoot("/kids", roots));
        Assert.Equal("/movies", DiscoverMap.ResolveRoot("/gone", roots));
        Assert.Equal("/movies", DiscoverMap.ResolveRoot(null, roots));
        Assert.Null(DiscoverMap.ResolveRoot("/movies", []));
    }

    [Fact]
    public void Movie_body_has_defaults_and_search()
    {
        var lookup = JsonNode.Parse("""{"title":"Dune","tmdbId":438631,"year":2021,"titleSlug":"dune-438631","images":[{"coverType":"poster"}],"ratings":{"x":1}}""")!.AsObject();
        var b = DiscoverMap.MovieBody(lookup, 4, "/movies");
        Assert.Equal("Dune", DiscoverMap.Str(b["title"]));
        Assert.Equal(438631, DiscoverMap.Int(b["tmdbId"]));
        Assert.Equal("dune-438631", DiscoverMap.Str(b["titleSlug"]));
        Assert.Equal(4, DiscoverMap.Int(b["qualityProfileId"]));
        Assert.Equal("/movies", DiscoverMap.Str(b["rootFolderPath"]));
        Assert.Equal("released", DiscoverMap.Str(b["minimumAvailability"]));
        Assert.True(b["monitored"]!.GetValue<bool>());
        Assert.True(b["addOptions"]!["searchForMovie"]!.GetValue<bool>());
        Assert.Single(b["images"]!.AsArray());
        Assert.Null(b["ratings"]);
    }

    [Theory]
    [InlineData("all", new[] { 1, 2, 5 })]
    [InlineData("first", new[] { 1 })]
    [InlineData("latest", new[] { 5 })]
    [InlineData("pick", new[] { 2, 5 })]
    public void Season_flags_by_mode_with_gaps_and_specials(string mode, int[] expected)
    {
        var flags = DiscoverMap.SeasonFlags([0, 1, 2, 5], mode, [2, 5, 0]);
        Assert.False(flags[0]);
        Assert.Equal(expected, flags.Where(f => f.Value).Select(f => f.Key).Order());
    }

    [Theory]
    [InlineData("all")]
    [InlineData("first")]
    [InlineData("latest")]
    [InlineData("pick")]
    public void Season_flags_with_only_specials_monitor_nothing_and_do_not_throw(string mode)
    {
        var flags = DiscoverMap.SeasonFlags([0], mode, [0]);
        Assert.Equal([0], flags.Keys);
        Assert.False(flags[0]);
        Assert.Empty(DiscoverMap.SeasonFlags([], mode, null));
    }

    [Fact]
    public void Series_body_per_mode()
    {
        var lookup = JsonNode.Parse("""{"title":"X","tvdbId":1,"seasons":[{"seasonNumber":0},{"seasonNumber":1},{"seasonNumber":2},{"seasonNumber":3}]}""")!.AsObject();
        static string Of(JsonObject b) =>
            b["addOptions"]!["monitor"]!.GetValue<string>() + ":" + string.Concat(b["seasons"]!.AsArray().Select(s => s!["monitored"]!.GetValue<bool>() ? "1" : "0"));
        Assert.Equal("firstSeason:0100", Of(DiscoverMap.SeriesBody(lookup, 1, "/tv", "first")));
        Assert.Equal("lastSeason:0001", Of(DiscoverMap.SeriesBody(lookup, 1, "/tv", "latest")));
        Assert.Equal("skip:0011", Of(DiscoverMap.SeriesBody(lookup, 1, "/tv", "pick", [2, 3])));
        var all = DiscoverMap.SeriesBody(lookup, 1, "/tv", "all");
        Assert.Equal("all:0111", Of(all));
        Assert.True(all["addOptions"]!["searchForMissingEpisodes"]!.GetValue<bool>());
    }

    [Fact]
    public void Request_parse_validates_the_season_choice()
    {
        Assert.Equal((null, null, null), RequestParse.Seasons("series", null, null));
        Assert.Equal((null, null, null), RequestParse.Seasons("movie", null, null));
        Assert.Equal((null, "first", null), RequestParse.Seasons("series", "first", null));
        var picked = RequestParse.Seasons("series", "pick", [3, 1, 3]);
        Assert.Null(picked.Error);
        Assert.Equal("pick", picked.Mode);
        Assert.Equal([1, 3], picked.Picked);
        Assert.NotNull(RequestParse.Seasons("movie", "all", null).Error);
        Assert.NotNull(RequestParse.Seasons("series", "some", null).Error);
        Assert.NotNull(RequestParse.Seasons("series", "pick", null).Error);
        Assert.NotNull(RequestParse.Seasons("series", "pick", []).Error);
        Assert.NotNull(RequestParse.Seasons("series", "pick", [0]).Error);
        Assert.NotNull(RequestParse.Seasons("series", "pick", [1001]).Error);
        Assert.NotNull(RequestParse.Seasons("series", "pick", Enumerable.Range(1, 201).ToList()).Error);
        Assert.Null(RequestParse.Seasons("series", "pick", Enumerable.Range(1, 200).ToList()).Error);
        Assert.NotNull(RequestParse.Seasons("series", "all", [1]).Error);
        Assert.NotNull(RequestParse.Seasons("series", null, [1]).Error);
    }

    [Fact]
    public void Series_body_monitors_every_regular_season_but_not_specials()
    {
        var lookup = JsonNode.Parse("""{"title":"Frieren","tvdbId":424536,"titleSlug":"frieren","seriesType":"anime","seasons":[{"seasonNumber":0,"monitored":true},{"seasonNumber":1,"monitored":false}]}""")!.AsObject();
        var b = DiscoverMap.SeriesBody(lookup, 2, "/tv");
        Assert.Equal([false, true], b["seasons"]!.AsArray().Select(s => s!["monitored"]!.GetValue<bool>()));
        Assert.Equal(2, b["seasons"]!.AsArray().Count);
        Assert.Equal("anime", DiscoverMap.Str(b["seriesType"]));
        Assert.True(b["seasonFolder"]!.GetValue<bool>());
        Assert.Equal("all", DiscoverMap.Str(b["addOptions"]!["monitor"]));
        Assert.True(b["addOptions"]!["searchForMissingEpisodes"]!.GetValue<bool>());
        Assert.Null(b["languageProfileId"]);
        Assert.Equal("standard", DiscoverMap.Str(DiscoverMap.SeriesBody(JsonNode.Parse("""{"title":"X","tvdbId":1}""")!.AsObject(), 1, "/tv")["seriesType"]));
    }

    [Fact]
    public void Arr_error_text_is_extracted()
    {
        Assert.Equal("This movie has already been added", ArrApi.ArrErrorText("""[{"propertyName":"TmdbId","errorMessage":"This movie has already been added"}]"""));
        Assert.Null(ArrApi.ArrErrorText("<html>"));
    }
}

public class RequestSettingsTests
{
    private static string? Apply(string json, out TerminalSettings result, TerminalSettings? current = null)
    {
        using var doc = JsonDocument.Parse(json);
        return SettingsUpdate.TryApply(current ?? TerminalSettings.Default, doc.RootElement.Clone(), out result);
    }

    [Fact]
    public void Add_defaults_set_and_clear()
    {
        Assert.Null(Apply("""{"movieProfileId":4,"movieRootFolder":" /movies ","seriesProfileId":2,"seriesRootFolder":"/tv"}""", out var s));
        Assert.Equal(TerminalSettings.Default with { MovieProfileId = 4, MovieRootFolder = "/movies", SeriesProfileId = 2, SeriesRootFolder = "/tv" }, s);
        Assert.Null(Apply("""{"movieProfileId":null,"seriesRootFolder":null}""", out s, s));
        Assert.Null(s.MovieProfileId);
        Assert.Null(s.SeriesRootFolder);
        Assert.Equal(2, s.SeriesProfileId);
    }

    [Theory]
    [InlineData("""{"movieProfileId":0}""")]
    [InlineData("""{"movieProfileId":"4"}""")]
    [InlineData("""{"seriesProfileId":1.5}""")]
    [InlineData("""{"movieRootFolder":""}""")]
    [InlineData("""{"movieRootFolder":"   "}""")]
    [InlineData("""{"seriesRootFolder":5}""")]
    [InlineData("""{"seriesRootFolder":"a\nb"}""")]
    public void Invalid_add_defaults_are_rejected(string json) => Assert.NotNull(Apply(json, out _));

    [Fact]
    public void Root_folder_length_limit()
    {
        Assert.Null(Apply($$"""{"movieRootFolder":"/{{new string('a', 299)}}"}""", out _));
        Assert.NotNull(Apply($$"""{"movieRootFolder":"/{{new string('a', 300)}}"}""", out _));
    }
}

/// <summary>Add-media endpoints with no Radarr/Sonarr/TMDB: 403 for users, 501 for admins, settings round trip.</summary>
public class RequestUnconfiguredTests : IDisposable
{
    private readonly TerminalApp _app = new();
    public void Dispose() => _app.Dispose();

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;

    [Fact]
    public async Task Capabilities_request_and_trending_off()
    {
        var caps = await Body(await _app.As("tok-admin").GetAsync("/api/capabilities"));
        Assert.False(caps.GetProperty("request").GetBoolean());
        Assert.False(caps.GetProperty("trending").GetBoolean());
    }

    [Fact]
    public async Task Users_get_403_admins_501()
    {
        var alice = _app.As("tok-alice");
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.GetAsync("/api/discover/search?q=dune")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.GetAsync("/api/discover/trending?kind=movie")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.PostAsync("/api/request", Json("""{"kind":"movie","tmdbId":1}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await alice.GetAsync("/api/request/options")).StatusCode);

        var admin = _app.As("tok-admin");
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/discover/search?q=dune")).StatusCode);
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/discover/trending?kind=movie")).StatusCode);
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.PostAsync("/api/request", Json("""{"kind":"movie","tmdbId":1}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/request/options")).StatusCode);
        Assert.Empty(_app.Upstream.Calls);
    }

    [Fact]
    public async Task Settings_round_trip_with_null_clear()
    {
        var admin = _app.As("tok-admin");
        var s = await Body(await admin.GetAsync("/api/settings"));
        foreach (var k in new[] { "movieProfileId", "movieRootFolder", "seriesProfileId", "seriesRootFolder" })
            Assert.Equal(JsonValueKind.Null, s.GetProperty(k).ValueKind);

        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsync("/api/settings",
            Json("""{"movieProfileId":4,"movieRootFolder":"/movies","seriesProfileId":2,"seriesRootFolder":"/tv"}"""))).StatusCode);
        s = await Body(await _app.As("tok-alice").GetAsync("/api/settings"));
        Assert.Equal(4, s.GetProperty("movieProfileId").GetInt32());
        Assert.Equal("/movies", s.GetProperty("movieRootFolder").GetString());
        Assert.Equal(2, s.GetProperty("seriesProfileId").GetInt32());
        Assert.Equal("/tv", s.GetProperty("seriesRootFolder").GetString());

        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsync("/api/settings", Json("""{"movieProfileId":null,"movieRootFolder":null}"""))).StatusCode);
        s = await Body(await admin.GetAsync("/api/settings"));
        Assert.Equal(JsonValueKind.Null, s.GetProperty("movieProfileId").ValueKind);
        Assert.Equal(JsonValueKind.Null, s.GetProperty("movieRootFolder").ValueKind);
        Assert.Equal(2, s.GetProperty("seriesProfileId").GetInt32());

        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsync("/api/settings", Json("""{"seriesProfileId":-1}"""))).StatusCode);
    }
}

/// <summary>Radarr, Sonarr and TMDB configured, all faked by <see cref="FakeHttp"/>.</summary>
public class RequestApiTests : IDisposable
{
    private const string Radarr = "http://radarr.test";
    private const string Sonarr = "http://sonarr.test";
    private const string Tmdb = RequestService.TmdbBase;
    private const string V3Key = "0123456789abcdef0123456789abcdef";

    private readonly TerminalApp _app = new(settings: new()
    {
        ["RADARR_URL"] = Radarr, ["RADARR_API_KEY"] = "radarr-key",
        ["SONARR_URL"] = Sonarr, ["SONARR_API_KEY"] = "sonarr-key",
        ["TMDB_API_KEY"] = V3Key,
    });
    private FakeHttp Up => _app.Upstream;

    public void Dispose() => _app.Dispose();

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
    private HttpClient Admin => _app.As("tok-admin");

    private void Choices(string arr, string profiles = """[{"id":1,"name":"Any"},{"id":4,"name":"1080+"}]""", string roots = """[{"id":1,"path":"/media/a"},{"id":2,"path":"/media/b"}]""")
    {
        Up.Get(arr + "/api/v3/qualityprofile", profiles);
        Up.Get(arr + "/api/v3/rootfolder", roots);
    }

    [Fact]
    public async Task Capabilities_request_and_trending_on()
    {
        var caps = await Body(await _app.As("tok-alice").GetAsync("/api/capabilities"));
        Assert.True(caps.GetProperty("request").GetBoolean());
        Assert.True(caps.GetProperty("trending").GetBoolean());
    }

    [Fact]
    public async Task Search_maps_movies_then_series()
    {
        Up.Get(Radarr + "/api/v3/movie/lookup?term=dune%20part", """
            [{"title":"Dune","year":2021,"tmdbId":438631,"id":12,"hasFile":true,"remotePoster":"https://image.tmdb.org/t/p/original/d.jpg"},
             {"title":"Dune","year":1984,"tmdbId":841}]
            """);
        Up.Get(Sonarr + "/api/v3/series/lookup?term=dune%20part", """[{"title":"Dune: Prophecy","year":2024,"tvdbId":400,"tmdbId":90228,"id":3,"statistics":{"episodeFileCount":0}}]""");
        var res = await Admin.GetAsync("/api/discover/search?q=%20dune%20part%20");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var items = (await Body(res)).GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(["movie", "movie", "series"], items.Select(i => i.GetProperty("kind").GetString()));
        Assert.Equal("available", items[0].GetProperty("state").GetString());
        Assert.Equal("https://image.tmdb.org/t/p/w342/d.jpg", items[0].GetProperty("posterUrl").GetString());
        Assert.Equal(JsonValueKind.Null, items[0].GetProperty("tvdbId").ValueKind);
        Assert.Equal("none", items[1].GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, items[1].GetProperty("posterUrl").ValueKind);
        Assert.Equal("downloading", items[2].GetProperty("state").GetString());
        Assert.Equal(400, items[2].GetProperty("tvdbId").GetInt32());
        Assert.Equal("radarr-key", Up.CallsTo(HttpMethod.Get, Radarr).Single().ApiKey);
    }

    [Fact]
    public async Task Search_survives_one_app_failing_but_not_both()
    {
        Up.Get(Radarr + "/api/v3/movie/lookup?term=dune", """[{"title":"Dune","tmdbId":438631}]""");
        Up.Status(HttpMethod.Get, Sonarr + "/api/v3/series/lookup?term=dune", HttpStatusCode.InternalServerError);
        var res = await Admin.GetAsync("/api/discover/search?q=dune");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Single((await Body(res)).GetProperty("items").EnumerateArray());

        Up.Status(HttpMethod.Get, Radarr + "/api/v3/movie/lookup?term=dune", HttpStatusCode.BadGateway);
        Assert.Equal(HttpStatusCode.BadGateway, (await Admin.GetAsync("/api/discover/search?q=dune")).StatusCode);
    }

    [Theory]
    [InlineData("")]
    [InlineData("a")]
    [InlineData("%20%20a%20%20")]
    public async Task Search_term_is_validated(string q)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/search?q=" + q)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/search?q=" + new string('x', 101))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/search")).StatusCode);
    }

    [Fact]
    public async Task Trending_movies_with_state_and_cache()
    {
        Up.Get(Tmdb + "/trending/movie/week?page=1&api_key=" + V3Key, """
            {"page":1,"results":[{"id":438631,"title":"Dune","overview":"Spice.","poster_path":"/d.jpg","release_date":"2021-09-15"},
                                 {"id":5,"title":"New","release_date":"2026-11-01"}]}
            """);
        Up.Get(Radarr + "/api/v3/movie", """[{"id":12,"tmdbId":438631,"hasFile":false}]""");
        var res = await Admin.GetAsync("/api/discover/trending?kind=movie");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var items = (await Body(res)).GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(2, items.Count);
        Assert.Equal("Dune", items[0].GetProperty("title").GetString());
        Assert.Equal(2021, items[0].GetProperty("year").GetInt32());
        Assert.Equal("https://image.tmdb.org/t/p/w342/d.jpg", items[0].GetProperty("posterUrl").GetString());
        Assert.Equal(438631, items[0].GetProperty("tmdbId").GetInt32());
        Assert.Equal("downloading", items[0].GetProperty("state").GetString());
        Assert.Equal("none", items[1].GetProperty("state").GetString());
        Assert.Null(Up.CallsTo(HttpMethod.Get, Tmdb + "/trending").Single().Auth); // v3 key goes in the query

        await Admin.GetAsync("/api/discover/trending?kind=movie");
        Assert.Single(Up.CallsTo(HttpMethod.Get, Tmdb + "/trending"));
        Assert.Single(Up.CallsTo(HttpMethod.Get, Radarr + "/api/v3/movie"));
    }

    private const string ArProviders = """
        {"id":438631,"results":{"AR":{"link":"x","flatrate":[{"logo_path":"/b.png","provider_name":"HBO Max","display_priority":35},
            {"logo_path":"/a.png","provider_name":"MovistarTV","display_priority":8}],
          "rent":[{"logo_path":"/r.png","provider_name":"Apple TV Store","display_priority":6}]},"US":{"flatrate":[{"provider_name":"Netflix"}]}}}
        """;

    [Fact]
    public async Task Trending_rows_carry_argentine_providers_and_cache_them()
    {
        Up.Get(Tmdb + "/trending/movie/week?page=1&api_key=" + V3Key, """{"results":[{"id":438631,"title":"Dune"},{"id":5,"title":"New"},{"id":6,"title":"Err"}]}""");
        Up.Get(Radarr + "/api/v3/movie", "[]");
        Up.Get(Tmdb + "/movie/438631/watch/providers?api_key=" + V3Key, ArProviders);
        Up.Get(Tmdb + "/movie/5/watch/providers?api_key=" + V3Key, """{"results":{"US":{"flatrate":[{"provider_name":"Netflix"}]}}}""");
        // id 6: unmatched route answers 599, so the lookup fails
        var items = (await Body(await Admin.GetAsync("/api/discover/trending?kind=movie"))).GetProperty("items").EnumerateArray().ToList();
        var p = items[0].GetProperty("providers").EnumerateArray().ToList();
        Assert.Equal(["MovistarTV", "HBO Max"], p.Select(x => x.GetProperty("name").GetString()));
        Assert.Equal("stream", p[0].GetProperty("kind").GetString());
        Assert.Equal("https://image.tmdb.org/t/p/w92/a.png", p[0].GetProperty("logoUrl").GetString());
        Assert.Equal(JsonValueKind.Null, items[1].GetProperty("providers").ValueKind); // no AR entry: nothing, not a guess
        Assert.Equal(JsonValueKind.Null, items[2].GetProperty("providers").ValueKind); // lookup failed: nothing
        Assert.Equal(3, Up.CallsTo(HttpMethod.Get, Tmdb + "/movie/").Count());

        await Admin.GetAsync("/api/discover/trending?kind=movie");
        Assert.Equal(4, Up.CallsTo(HttpMethod.Get, Tmdb + "/movie/").Count()); // answers cached; only the failure is retried
    }

    [Fact]
    public async Task Trending_and_search_items_carry_streamingOn_and_letterboxd_rating()
    {
        var put = await Admin.PutAsync("/api/settings", new StringContent("""{"streamingServices":[8]}""", System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.NoContent, put.StatusCode);
        Microsoft.Extensions.DependencyInjection.ServiceProviderServiceExtensions.GetRequiredService<Store>(_app.Services).SetLetterboxdRating("movie", 1, new LetterboxdRatingRow("a", 3.9, false, DateTimeOffset.UtcNow));
        Up.Get(Tmdb + "/trending/movie/week?page=1&api_key=" + V3Key, """{"results":[{"id":1,"title":"On Netflix"},{"id":2,"title":"Not"}]}""");
        Up.Get(Radarr + "/api/v3/movie", "[]");
        Up.Get(Tmdb + "/movie/1/watch/providers?api_key=" + V3Key, """{"results":{"AR":{"flatrate":[{"provider_id":8,"provider_name":"Netflix","display_priority":1}]}}}""");
        Up.Get(Tmdb + "/movie/2/watch/providers?api_key=" + V3Key, """{"results":{}}""");
        var items = (await Body(await Admin.GetAsync("/api/discover/trending?kind=movie"))).GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(["Netflix"], items[0].GetProperty("streamingOn").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal(3.9, items[0].GetProperty("letterboxdRating").GetDouble());
        Assert.Equal(0, items[1].GetProperty("streamingOn").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, items[1].GetProperty("letterboxdRating").ValueKind);

        // Search never sent providers and still doesn't, but its items are flagged too (providers fetched for it).
        Up.Get(Radarr + "/api/v3/movie/lookup?term=net", """[{"title":"On Netflix","year":2020,"tmdbId":1}]""");
        var found = (await Body(await Admin.GetAsync("/api/discover/search?q=net"))).GetProperty("items")[0];
        Assert.Equal(["Netflix"], found.GetProperty("streamingOn").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal(JsonValueKind.Null, found.GetProperty("providers").ValueKind);
        Assert.Equal(3.9, found.GetProperty("letterboxdRating").GetDouble());
    }

    [Fact]
    public async Task Trending_series_use_the_tv_providers_endpoint()
    {
        Up.Get(Tmdb + "/trending/tv/week?page=1&api_key=" + V3Key, """{"results":[{"id":209867,"name":"Frieren"}]}""");
        Up.Get(Sonarr + "/api/v3/series", "[]");
        Up.Get(Tmdb + "/tv/209867/watch/providers?api_key=" + V3Key, """{"results":{"AR":{"ads":[{"provider_name":"Pluto TV"}]}}}""");
        var item = (await Body(await Admin.GetAsync("/api/discover/trending?kind=series"))).GetProperty("items")[0];
        var p = item.GetProperty("providers")[0];
        Assert.Equal("Pluto TV", p.GetProperty("name").GetString());
        Assert.Equal("ads", p.GetProperty("kind").GetString());
        Assert.Equal(JsonValueKind.Null, p.GetProperty("logoUrl").ValueKind);
    }

    [Fact]
    public async Task Trending_series_matches_sonarr_by_tmdb_id()
    {
        Up.Get(Tmdb + "/trending/tv/week?page=1&api_key=" + V3Key, """{"results":[{"id":209867,"name":"Frieren","first_air_date":"2023-09-29"}]}""");
        Up.Get(Sonarr + "/api/v3/series", """[{"id":5,"tvdbId":424536,"tmdbId":209867,"statistics":{"episodeFileCount":28}}]""");
        var item = (await Body(await Admin.GetAsync("/api/discover/trending?kind=series"))).GetProperty("items")[0];
        Assert.Equal("series", item.GetProperty("kind").GetString());
        Assert.Equal("Frieren", item.GetProperty("title").GetString());
        Assert.Equal(209867, item.GetProperty("tmdbId").GetInt32());
        Assert.Equal(JsonValueKind.Null, item.GetProperty("tvdbId").ValueKind);
        Assert.Equal("available", item.GetProperty("state").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/trending?kind=book")).StatusCode);
    }

    [Fact]
    public async Task Add_movie_posts_defaults_and_drops_library_cache()
    {
        Up.Get(Tmdb + "/trending/movie/week?page=1&api_key=" + V3Key, """{"results":[{"id":438631,"title":"Dune"}]}""");
        Up.Get(Radarr + "/api/v3/movie", "[]");
        await Admin.GetAsync("/api/discover/trending?kind=movie");

        Up.Get(Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=438631",
            """{"title":"Dune","tmdbId":438631,"year":2021,"titleSlug":"dune-438631","images":[{"coverType":"poster","remoteUrl":"https://x/p.jpg"}]}""");
        Up.Get(Radarr + "/api/v3/movie?tmdbId=438631", "[]");
        Choices(Radarr);
        Up.Json(HttpMethod.Post, Radarr + "/api/v3/movie", """{"id":99,"title":"Dune","tmdbId":438631}""", HttpStatusCode.Created);

        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"movie","tmdbId":438631}"""));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Body(res);
        Assert.Equal("Dune", body.GetProperty("title").GetString());
        Assert.Equal("downloading", body.GetProperty("state").GetString());
        Assert.Contains("Added Dune", body.GetProperty("message").GetString());

        var post = Assert.Single(Up.CallsTo(HttpMethod.Post, Radarr));
        Assert.Equal("radarr-key", post.ApiKey);
        var sent = JsonNode.Parse(post.Body!)!;
        Assert.Equal(4, sent["qualityProfileId"]!.GetValue<int>()); // "1080+" picked with nothing saved
        Assert.Equal("/media/a", sent["rootFolderPath"]!.GetValue<string>());
        Assert.Equal("released", sent["minimumAvailability"]!.GetValue<string>());
        Assert.True(sent["addOptions"]!["searchForMovie"]!.GetValue<bool>());
        Assert.True(sent["monitored"]!.GetValue<bool>());
        Assert.Equal("dune-438631", sent["titleSlug"]!.GetValue<string>());

        // The trending row sees the change right away.
        await Admin.GetAsync("/api/discover/trending?kind=movie");
        Assert.Equal(2, Up.CallsTo(HttpMethod.Get, Radarr + "/api/v3/movie").Count(c => c.Url == Radarr + "/api/v3/movie"));
    }

    [Fact]
    public async Task Add_movie_uses_saved_defaults()
    {
        await Admin.PutAsync("/api/settings", Json("""{"movieProfileId":1,"movieRootFolder":"/media/b"}"""));
        Up.Get(Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=7", """{"title":"Seven","tmdbId":7}""");
        Up.Get(Radarr + "/api/v3/movie?tmdbId=7", "[]");
        Choices(Radarr);
        Up.Json(HttpMethod.Post, Radarr + "/api/v3/movie", """{"id":1,"title":"Seven"}""");
        Assert.Equal(HttpStatusCode.OK, (await Admin.PostAsync("/api/request", Json("""{"kind":"movie","tmdbId":7}"""))).StatusCode);
        var sent = JsonNode.Parse(Up.CallsTo(HttpMethod.Post, Radarr).Single().Body!)!;
        Assert.Equal(1, sent["qualityProfileId"]!.GetValue<int>());
        Assert.Equal("/media/b", sent["rootFolderPath"]!.GetValue<string>());
    }

    [Fact]
    public async Task Add_movie_already_in_radarr_is_409()
    {
        Up.Get(Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=438631", """{"title":"Dune","tmdbId":438631,"id":12}""");
        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"movie","tmdbId":438631}"""));
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Equal("Dune is already in Radarr", (await Body(res)).GetProperty("error").GetString());
        Assert.Empty(Up.CallsTo(HttpMethod.Post, Radarr));
    }

    [Fact]
    public async Task Add_without_resolvable_profile_is_409()
    {
        Up.Get(Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=7", """{"title":"Seven","tmdbId":7}""");
        Up.Get(Radarr + "/api/v3/movie?tmdbId=7", "[]");
        Choices(Radarr, profiles: """[{"id":1,"name":"Any"},{"id":2,"name":"HD"}]""");
        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"movie","tmdbId":7}"""));
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Equal("Pick add defaults in Terminal Settings", (await Body(res)).GetProperty("error").GetString());
    }

    [Fact]
    public async Task Add_series_by_tvdb_id()
    {
        Up.Get(Sonarr + "/api/v3/series/lookup?term=tvdb%3A424536", """
            [{"title":"Frieren","tvdbId":424536,"titleSlug":"frieren","seasons":[{"seasonNumber":1,"monitored":false},{"seasonNumber":2,"monitored":false}]}]
            """);
        Up.Get(Sonarr + "/api/v3/series?tvdbId=424536", "[]");
        Choices(Sonarr, profiles: """[{"id":3,"name":"HD-1080p"}]""", roots: """[{"path":"/tv"}]""");
        Up.Json(HttpMethod.Post, Sonarr + "/api/v3/series", """{"id":5,"title":"Frieren"}""", HttpStatusCode.Created);

        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"series","tvdbId":424536}"""));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var sent = JsonNode.Parse(Up.CallsTo(HttpMethod.Post, Sonarr).Single().Body!)!;
        Assert.Equal(3, sent["qualityProfileId"]!.GetValue<int>()); // the only profile
        Assert.Equal("/tv", sent["rootFolderPath"]!.GetValue<string>());
        Assert.True(sent["seasonFolder"]!.GetValue<bool>());
        Assert.Equal("standard", sent["seriesType"]!.GetValue<string>());
        Assert.Equal("all", sent["addOptions"]!["monitor"]!.GetValue<string>());
        Assert.True(sent["addOptions"]!["searchForMissingEpisodes"]!.GetValue<bool>());
        Assert.All(sent["seasons"]!.AsArray(), s => Assert.True(s!["monitored"]!.GetValue<bool>()));
        Assert.Null(sent["languageProfileId"]);
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Tmdb));
    }

    private void SeriesAddSetup()
    {
        Up.Get(Sonarr + "/api/v3/series/lookup?term=tvdb%3A424536", """
            [{"title":"Frieren","tvdbId":424536,"seasons":[{"seasonNumber":0},{"seasonNumber":1},{"seasonNumber":2},{"seasonNumber":3}]}]
            """);
        Up.Get(Sonarr + "/api/v3/series?tvdbId=424536", "[]");
        Choices(Sonarr, profiles: """[{"id":3,"name":"HD-1080p"}]""", roots: """[{"path":"/tv"}]""");
        Up.Json(HttpMethod.Post, Sonarr + "/api/v3/series", """{"id":5,"title":"Frieren"}""", HttpStatusCode.Created);
    }

    private JsonNode SentSeries() => JsonNode.Parse(Up.CallsTo(HttpMethod.Post, Sonarr).Single().Body!)!;

    [Fact]
    public async Task Add_series_first_season_only()
    {
        SeriesAddSetup();
        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"series","tvdbId":424536,"monitor":"first"}"""));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var sent = SentSeries();
        Assert.Equal("firstSeason", sent["addOptions"]!["monitor"]!.GetValue<string>());
        Assert.Equal([false, true, false, false], sent["seasons"]!.AsArray().Select(s => s!["monitored"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task Add_series_picked_seasons()
    {
        SeriesAddSetup();
        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"series","tvdbId":424536,"monitor":"pick","seasons":[3,2,2]}"""));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var sent = SentSeries();
        Assert.Equal("skip", sent["addOptions"]!["monitor"]!.GetValue<string>());
        Assert.Equal([false, false, true, true], sent["seasons"]!.AsArray().Select(s => s!["monitored"]!.GetValue<bool>()));
        Assert.True(sent["addOptions"]!["searchForMissingEpisodes"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Add_series_pick_of_a_missing_season_is_422_and_adds_nothing()
    {
        SeriesAddSetup();
        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"series","tvdbId":424536,"monitor":"pick","seasons":[2,9]}"""));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, res.StatusCode);
        Assert.Equal("Season 9 doesn't exist", (await Body(res)).GetProperty("error").GetString());
        Assert.Empty(Up.CallsTo(HttpMethod.Post, Sonarr));
    }

    [Fact]
    public async Task Add_series_without_monitor_uses_the_saved_setting()
    {
        SeriesAddSetup();
        Assert.Equal(HttpStatusCode.NoContent, (await Admin.PutAsync("/api/settings", Json("""{"seriesMonitor":"latest"}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Admin.PostAsync("/api/request", Json("""{"kind":"series","tvdbId":424536}"""))).StatusCode);
        var sent = SentSeries();
        Assert.Equal("lastSeason", sent["addOptions"]!["monitor"]!.GetValue<string>());
        Assert.Equal([false, false, false, true], sent["seasons"]!.AsArray().Select(s => s!["monitored"]!.GetValue<bool>()));
    }

    [Theory]
    [InlineData("""{"kind":"series","tvdbId":1,"monitor":"some"}""")]
    [InlineData("""{"kind":"series","tvdbId":1,"monitor":"pick"}""")]
    [InlineData("""{"kind":"series","tvdbId":1,"monitor":"pick","seasons":[0]}""")]
    [InlineData("""{"kind":"series","tvdbId":1,"monitor":"all","seasons":[1]}""")]
    [InlineData("""{"kind":"movie","tmdbId":1,"monitor":"all"}""")]
    public async Task Request_rejects_a_bad_season_choice(string body)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.PostAsync("/api/request", Json(body))).StatusCode);
        Assert.Empty(Up.CallsTo(HttpMethod.Post, Sonarr));
    }

    [Fact]
    public async Task Series_monitor_setting_round_trips_and_rejects_bad_values()
    {
        Assert.Equal("all", (await Body(await Admin.GetAsync("/api/settings"))).GetProperty("seriesMonitor").GetString());
        Assert.Equal(HttpStatusCode.NoContent, (await Admin.PutAsync("/api/settings", Json("""{"seriesMonitor":"first"}"""))).StatusCode);
        Assert.Equal("first", (await Body(await Admin.GetAsync("/api/settings"))).GetProperty("seriesMonitor").GetString());
        foreach (var bad in new[] { """{"seriesMonitor":"pick"}""", """{"seriesMonitor":null}""", """{"seriesMonitor":1}""" })
            Assert.Equal(HttpStatusCode.BadRequest, (await Admin.PutAsync("/api/settings", Json(bad))).StatusCode);
        Assert.Equal("first", (await Body(await Admin.GetAsync("/api/settings"))).GetProperty("seriesMonitor").GetString());
    }

    [Fact]
    public async Task Add_series_from_tmdb_resolves_tvdb_id()
    {
        Up.Get(Tmdb + "/tv/209867/external_ids?api_key=" + V3Key, """{"id":209867,"tvdb_id":424536,"imdb_id":"tt22248376"}""");
        Up.Get(Sonarr + "/api/v3/series/lookup?term=tvdb%3A424536", """[{"title":"Frieren","tvdbId":424536,"id":5}]""");
        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"series","tmdbId":209867}"""));
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode); // resolved, then found already in Sonarr
        Assert.Equal("Frieren is already in Sonarr", (await Body(res)).GetProperty("error").GetString());

        Up.Get(Tmdb + "/tv/1/external_ids?api_key=" + V3Key, """{"id":1,"tvdb_id":null}""");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Admin.PostAsync("/api/request", Json("""{"kind":"series","tmdbId":1}"""))).StatusCode);
    }

    [Theory]
    [InlineData("""{"kind":"book","tmdbId":1}""")]
    [InlineData("""{"kind":"movie"}""")]
    [InlineData("""{"kind":"movie","tvdbId":5}""")]
    [InlineData("""{"kind":"series"}""")]
    [InlineData("""{"kind":"movie","tmdbId":-3}""")]
    [InlineData("""{"tmdbId":1}""")]
    [InlineData("not json")]
    public async Task Bad_request_bodies_are_400(string json)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.PostAsync("/api/request", Json(json))).StatusCode);
        Assert.Empty(Up.Calls);
    }

    [Fact]
    public async Task Radarr_rejection_is_502_with_its_message()
    {
        Up.Get(Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=7", """{"title":"Seven","tmdbId":7}""");
        Up.Get(Radarr + "/api/v3/movie?tmdbId=7", "[]");
        Choices(Radarr);
        Up.Json(HttpMethod.Post, Radarr + "/api/v3/movie", """[{"errorMessage":"Root folder is not writable"}]""", HttpStatusCode.BadRequest);
        var res = await Admin.PostAsync("/api/request", Json("""{"kind":"movie","tmdbId":7}"""));
        Assert.Equal(HttpStatusCode.BadGateway, res.StatusCode);
        Assert.Contains("Root folder is not writable", (await Body(res)).GetProperty("error").GetString());
    }

    [Fact]
    public async Task Options_list_choices_and_effective_defaults()
    {
        await Admin.PutAsync("/api/settings", Json("""{"seriesProfileId":9,"seriesRootFolder":"/gone"}"""));
        Choices(Radarr);
        Choices(Sonarr, profiles: """[{"id":9,"name":"Anime"},{"id":10,"name":"HD"}]""", roots: """[{"path":"/tv"},{"path":"/anime"}]""");
        var res = await Admin.GetAsync("/api/request/options");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var o = await Body(res);
        Assert.Equal(2, o.GetProperty("movie").GetProperty("profiles").GetArrayLength());
        Assert.Equal("1080+", o.GetProperty("movie").GetProperty("profiles")[1].GetProperty("name").GetString());
        Assert.Equal("/media/b", o.GetProperty("movie").GetProperty("roots")[1].GetProperty("path").GetString());
        var d = o.GetProperty("defaults");
        Assert.Equal(4, d.GetProperty("movieProfileId").GetInt32());
        Assert.Equal("/media/a", d.GetProperty("movieRootFolder").GetString());
        Assert.Equal(9, d.GetProperty("seriesProfileId").GetInt32());
        Assert.Equal("/tv", d.GetProperty("seriesRootFolder").GetString());
    }
}

/// <summary>A TMDB v4 read access token goes in a Bearer header, not the query; only Radarr configured.</summary>
public class RequestTmdbV4Tests : IDisposable
{
    private const string Token = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl";
    private readonly TerminalApp _app = new(settings: new()
    {
        ["RADARR_URL"] = "http://radarr.test", ["RADARR_API_KEY"] = "radarr-key", ["TMDB_API_KEY"] = Token,
    });
    public void Dispose() => _app.Dispose();

    [Fact]
    public async Task Bearer_header_and_series_needs_sonarr()
    {
        _app.Upstream.Get(RequestService.TmdbBase + "/trending/movie/week?page=1", """{"results":[]}""");
        _app.Upstream.Get("http://radarr.test/api/v3/movie", "[]");
        var admin = _app.As("tok-admin");
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync("/api/discover/trending?kind=movie")).StatusCode);
        Assert.Equal("Bearer " + Token, _app.Upstream.CallsTo(HttpMethod.Get, RequestService.TmdbBase).Single().Auth);

        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/discover/trending?kind=series")).StatusCode);
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.PostAsync("/api/request",
            new StringContent("""{"kind":"series","tvdbId":1}""", Encoding.UTF8, "application/json"))).StatusCode);
        var opts = JsonDocument.Parse(await (await admin.GetAsync("/api/capabilities")).Content.ReadAsStringAsync()).RootElement;
        Assert.True(opts.GetProperty("trending").GetBoolean());
    }
}

/// <summary>Pure parsing of TMDB watch/providers for Argentina.</summary>
public class WatchProvidersTests
{
    private static List<WatchProvider>? Parse(string json, string region = "AR") => WatchProviders.Parse(JsonNode.Parse(json) as JsonObject, region);

    [Fact]
    public void Orders_by_kind_then_priority_dedupes_and_ignores_rent_buy()
    {
        var p = Parse("""
            {"results":{"AR":{"flatrate":[{"provider_name":"B","display_priority":9,"logo_path":"/b.png"},{"provider_name":"A","display_priority":2}],
              "free":[{"provider_name":"a","display_priority":1},{"provider_name":"Tubi","display_priority":3}],
              "ads":[{"provider_name":"Pluto"}],"rent":[{"provider_name":"R"}],"buy":[{"provider_name":"X"}]}}}
            """)!;
        Assert.Equal(["A", "B", "Tubi", "Pluto"], p.Select(x => x.Name));
        Assert.Equal(["stream", "stream", "free", "ads"], p.Select(x => x.Kind));
        Assert.Equal("https://image.tmdb.org/t/p/w92/b.png", p[1].LogoUrl);
        Assert.Null(p[0].LogoUrl);
    }

    [Theory]
    [InlineData("""{"results":{}}""")]
    [InlineData("""{"results":{"US":{"flatrate":[{"provider_name":"Netflix"}]}}}""")]
    [InlineData("""{"results":{"AR":{"rent":[{"provider_name":"R"}],"buy":[{"provider_name":"B"}]}}}""")]
    [InlineData("""{"results":{"AR":{"flatrate":[{"provider_name":"  "},{"logo_path":"/x.png"}]}}}""")]
    [InlineData("""{"results":{"AR":{"flatrate":"nope"}}}""")]
    [InlineData("""{}""")]
    public void Nothing_to_show_is_null(string json) => Assert.Null(Parse(json));

    [Fact]
    public void Null_response_and_bad_logo_paths()
    {
        Assert.Null(WatchProviders.Parse(null));
        var p = Parse("""{"results":{"AR":{"flatrate":[{"provider_name":"X","logo_path":"../evil"}]}}}""")!;
        Assert.Null(p[0].LogoUrl);
    }

    [Fact]
    public void Region_can_be_chosen() => Assert.Equal("Netflix", Parse("""{"results":{"US":{"flatrate":[{"provider_name":"Netflix"}]}}}""", "US")![0].Name);
}
