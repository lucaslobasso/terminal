using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Terminal.Server;

namespace Terminal.Server.Tests;

/// <summary>Streaming services (setting, catalogue, streamingOn), Letterboxd ratings by TMDB id, /api/titles/*, feed exclusion.</summary>
public class StreamingLogicTests
{
    private static JsonObject Obj(string json) => JsonNode.Parse(json)!.AsObject();

    [Fact]
    public void Providers_carry_their_tmdb_id()
    {
        var p = WatchProviders.Parse(Obj("""
            {"results":{"AR":{
              "flatrate":[{"provider_id":8,"provider_name":"Netflix","logo_path":"/n.jpg","display_priority":2},
                          {"provider_id":337,"provider_name":"Disney Plus","display_priority":1}],
              "free":[{"provider_id":300,"provider_name":"Pluto TV","display_priority":1}],
              "ads":[{"provider_name":"No Id","display_priority":1}],
              "rent":[{"provider_id":2,"provider_name":"Apple TV","display_priority":1}]}}}
            """))!;
        Assert.Equal([337, 8, 300, 0], p.Select(x => x.Id));
        Assert.Equal(new WatchProvider(8, "Netflix", "https://image.tmdb.org/t/p/w92/n.jpg", "stream"), p[1]);
        Assert.Equal("ads", p[3].Kind);
    }

    [Fact]
    public void StreamingOn_counts_subscription_and_free_services_that_were_picked()
    {
        var p = new List<WatchProvider>
        {
            new(8, "Netflix", null, "stream"), new(300, "Pluto TV", null, "free"), new(9, "Prime Ads", null, "ads"), new(0, "Unknown", null, "stream"),
        };
        Assert.Equal(["Netflix", "Pluto TV"], WatchProviders.StreamingOn(p, [8, 300, 9, 0]));
        Assert.Empty(WatchProviders.StreamingOn(p, []));
        Assert.Empty(WatchProviders.StreamingOn(null, [8]));
        Assert.Empty(WatchProviders.StreamingOn(p, [337]));
    }

    [Fact]
    public void Catalogue_merges_movie_and_tv_by_id_in_region_priority_order()
    {
        var movie = Obj("""
            {"results":[
              {"provider_id":8,"provider_name":"Netflix","logo_path":"/n.jpg","display_priority":5,"display_priorities":{"AR":1}},
              {"provider_id":2,"provider_name":"Apple TV","logo_path":"/a.jpg","display_priority":0,"display_priorities":{"US":0}},
              {"provider_id":0,"provider_name":"Bad"},
              {"provider_id":7,"provider_name":""}]}
            """);
        var tv = Obj("""
            {"results":[
              {"provider_id":8,"provider_name":"Netflix","display_priority":9,"display_priorities":{"AR":3}},
              {"provider_id":1899,"provider_name":"Max","logo_path":"/m.jpg","display_priorities":{"AR":0}}]}
            """);
        var all = WatchProviders.Catalogue(movie, tv);
        Assert.Equal([2, 1899, 8], all.Select(s => s.Id)); // global 0 (no AR entry) and AR 0 tie: by name; then AR 1
        Assert.Equal(new StreamingService(8, "Netflix", "https://image.tmdb.org/t/p/w92/n.jpg"), all[2]);
        Assert.Empty(WatchProviders.Catalogue(null, null));
    }

    private static string? Apply(string json, out TerminalSettings result, TerminalSettings? current = null)
    {
        using var doc = JsonDocument.Parse(json);
        return SettingsUpdate.TryApply(current ?? TerminalSettings.Default, doc.RootElement.Clone(), out result);
    }

    [Fact]
    public void StreamingServices_setting_validation()
    {
        Assert.Null(Apply("""{"streamingServices":[8,337,8]}""", out var s));
        Assert.Equal([8, 337], s.StreamingServices);
        Assert.Null(Apply("""{"streamingServices":null}""", out s, s));
        Assert.Empty(s.StreamingServices);
        Assert.Null(Apply("""{"streamingServices":[]}""", out s));
        Assert.Equal(TerminalSettings.Default, s); // shared empty list: still equal to the default
        var fifty = "[" + string.Join(",", Enumerable.Range(1, 50)) + "]";
        Assert.Null(Apply($$"""{"streamingServices":{{fifty}}}""", out s));
        Assert.Equal(50, s.StreamingServices.Count);
        foreach (var bad in new[] { "[0]", "[-1]", "[1.5]", "[\"8\"]", "8", "{}", "[" + string.Join(",", Enumerable.Range(1, 51)) + "]", "[2000000]" })
            Assert.NotNull(Apply($$"""{"streamingServices":{{bad}}}""", out _));
    }

    [Fact]
    public void Film_slug_from_a_letterboxd_address()
    {
        Assert.Equal("fight-club", LetterboxdRatings.FilmSlug(new Uri("https://letterboxd.com/film/fight-club/")));
        Assert.Equal("fight-club", LetterboxdRatings.FilmSlug(new Uri("https://letterboxd.com/film/fight-club")));
        Assert.Null(LetterboxdRatings.FilmSlug(new Uri("https://letterboxd.com/tmdb/550/")));
        Assert.Null(LetterboxdRatings.FilmSlug(new Uri("https://evil.example/film/fight-club/")));
        Assert.Null(LetterboxdRatings.FilmSlug(new Uri("https://letterboxd.com/film/fight-club/reviews/")));
    }

    [Fact]
    public void Freshness_windows()
    {
        var now = DateTimeOffset.UtcNow;
        Assert.True(LetterboxdRatings.Fresh(new LetterboxdRatingRow("a", 3, false, now.AddDays(-13)), now));
        Assert.False(LetterboxdRatings.Fresh(new LetterboxdRatingRow("a", 3, false, now.AddDays(-15)), now));
        Assert.True(LetterboxdRatings.Fresh(new LetterboxdRatingRow(null, null, true, now.AddDays(-29)), now));
        Assert.False(LetterboxdRatings.Fresh(new LetterboxdRatingRow(null, null, true, now.AddDays(-31)), now));
    }

    [Fact]
    public void Radarr_feed_leaves_out_streaming_movies()
    {
        var films = new[]
        {
            new LetterboxdFilmInfo("a", 1, "movie", "A", 2000, null, null, null), new LetterboxdFilmInfo("b", 2, "movie", "B", 2000, null, null, null),
            new LetterboxdFilmInfo("c", 3, "tv", "C", 2000, null, null, null),
        }.ToDictionary(f => f.Slug);
        Assert.Equal([1, 2], LetterboxdLists.RadarrMovieIds(["a", "b", "c", "a"], films));
        Assert.Equal([1], LetterboxdLists.Radarr(["a", "b", "c"], films, new HashSet<int> { 2 }).Select(i => i.Id));
        Assert.Equal([1, 2], LetterboxdLists.Radarr(["a", "b", "c"], films).Select(i => i.Id));
    }

    [Fact]
    public void Detail_page_keeps_tmdb_rating_apart()
    {
        var item = new DiscoverItem("movie", "Dune", 2021, null, null, 1, null, "none");
        var arr = DetailParts.Empty with { Rating = 8.1 };
        var d = DetailMap.Compose(item, arr, DetailParts.Empty with { Rating = 7.8 }, null);
        Assert.Equal(8.1, d.Rating);
        Assert.Equal(7.8, d.TmdbRating);
        Assert.Null(DetailMap.Compose(item, arr, null, null).TmdbRating);
    }
}

public class StreamingStoreTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("terminal-stream-").FullName;

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(_dir, true); } catch { }
    }

    [Fact]
    public void Setting_round_trips_as_csv_and_defaults_empty()
    {
        var store = new Store(_dir);
        Assert.Equal(TerminalSettings.Default, store.GetSettings());
        store.SetSettings(TerminalSettings.Default with { StreamingServices = [8, 337] });
        Assert.Equal([8, 337], new Store(_dir).GetSettings().StreamingServices);
        store.SetSettings(TerminalSettings.Default);
        Assert.Equal(TerminalSettings.Default, store.GetSettings());
        Assert.Equal([8, 9], Store.ParseIdCsv("8, x,9,8,-1,"));
    }

    [Fact]
    public void Provider_and_rating_caches()
    {
        var store = new Store(_dir);
        var now = DateTimeOffset.UtcNow;
        Assert.False(store.GetTitleProviders("movie", 1, now.AddDays(-1)).Known);
        store.SetTitleProviders("movie", 1, [new WatchProvider(8, "Netflix", null, "stream")], now);
        store.SetTitleProviders("series", 1, null, now.AddDays(-2));
        var (known, list, _) = store.GetTitleProviders("movie", 1, now.AddDays(-1));
        Assert.True(known);
        Assert.Equal(8, list!.Single().Id);
        Assert.False(store.GetTitleProviders("series", 1, now.AddDays(-1)).Known); // stale
        Assert.True(store.GetTitleProviders("series", 1, now.AddDays(-3)).Known);
        Assert.Null(store.GetTitleProviders("series", 1, now.AddDays(-3)).Providers);

        store.SetLetterboxdRating("movie", 550, new LetterboxdRatingRow("fight-club", 4.27, false, now));
        store.SetLetterboxdRating("series", 70523, new LetterboxdRatingRow(null, null, true, now));
        // A scraped watchlist film page counts too, also for a series that Letterboxd lists as tv.
        store.UpsertLetterboxdFilm(new LetterboxdFilmInfo("dark", 70523, "tv", "Dark", 2017, 4.4, null, null));
        store.UpsertLetterboxdFilm(new LetterboxdFilmInfo("heat", 949, "movie", "Heat", 1995, 4.31, null, null));
        var found = store.GetLetterboxdRatings([("movie", 550), ("series", 70523), ("movie", 949), ("series", 949), ("movie", 2)]);
        Assert.Equal(4.27, found[("movie", 550)].AvgRating);
        Assert.Equal(4.4, found[("series", 70523)].AvgRating);
        Assert.False(found[("series", 70523)].Missing);
        Assert.Equal("heat", found[("movie", 949)].Slug);
        Assert.False(found.ContainsKey(("series", 949)));
        Assert.False(found.ContainsKey(("movie", 2)));
    }
}

public class StreamingApiTests : IDisposable
{
    private const string Lb = "https://letterboxd.com";
    private const string V3Key = "0123456789abcdef0123456789abcdef";
    private const string Tmdb = RequestService.TmdbBase;

    private readonly TerminalApp _app = new(settings: new() { ["TMDB_API_KEY"] = V3Key });

    public StreamingApiTests() => _app.Services.GetRequiredService<LetterboxdScraper>().Delay = TimeSpan.Zero;
    public void Dispose() => _app.Dispose();

    private FakeHttp Up => _app.Upstream;
    private Store Store => _app.Services.GetRequiredService<Store>();
    private LetterboxdRatings Ratings => _app.Services.GetRequiredService<LetterboxdRatings>();
    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
    private static string K(string pathAndQuery) => Tmdb + pathAndQuery + (pathAndQuery.Contains('?') ? "&" : "?") + "api_key=" + V3Key;

    private void Html(string url, string html, HttpStatusCode status = HttpStatusCode.OK) =>
        Up.On(HttpMethod.Get, url, _ => new HttpResponseMessage(status) { Content = new StringContent(html, Encoding.UTF8, "text/html") });

    private void Redirect(string url, string location) =>
        Up.On(HttpMethod.Get, url, _ =>
        {
            var r = new HttpResponseMessage(HttpStatusCode.Found);
            r.Headers.Location = new Uri(location, UriKind.RelativeOrAbsolute);
            return r;
        });

    private async Task Services(string json) =>
        Assert.Equal(HttpStatusCode.NoContent, (await _app.As("tok-admin").PutAsync("/api/settings", Json($$"""{"streamingServices":{{json}}}"""))).StatusCode);

    [Fact]
    public async Task Setting_is_saved_and_returned()
    {
        Assert.Equal(0, (await Body(await _app.As("tok-alice").GetAsync("/api/settings"))).GetProperty("streamingServices").GetArrayLength());
        await Services("[8,337]");
        var s = await Body(await _app.As("tok-alice").GetAsync("/api/settings"));
        Assert.Equal([8, 337], s.GetProperty("streamingServices").EnumerateArray().Select(x => x.GetInt32()));
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-admin").PutAsync("/api/settings", Json("""{"streamingServices":["netflix"]}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").PutAsync("/api/settings", Json("""{"streamingServices":[1]}"""))).StatusCode);
    }

    [Fact]
    public async Task Services_catalogue_is_admin_only_merged_and_cached()
    {
        Up.Get(K("/watch/providers/movie?watch_region=AR"), """{"results":[{"provider_id":8,"provider_name":"Netflix","logo_path":"/n.jpg","display_priorities":{"AR":2}}]}""");
        Up.Get(K("/watch/providers/tv?watch_region=AR"), """{"results":[{"provider_id":8,"provider_name":"Netflix","display_priorities":{"AR":2}},{"provider_id":1899,"provider_name":"Max","display_priorities":{"AR":1}}]}""");
        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").GetAsync("/api/streaming/services")).StatusCode);
        var list = (await Body(await _app.As("tok-admin").GetAsync("/api/streaming/services"))).EnumerateArray().ToList();
        Assert.Equal([1899, 8], list.Select(x => x.GetProperty("id").GetInt32()));
        Assert.Equal("Netflix", list[1].GetProperty("name").GetString());
        Assert.Equal("https://image.tmdb.org/t/p/w92/n.jpg", list[1].GetProperty("logoUrl").GetString());
        Assert.Equal(JsonValueKind.Null, list[0].GetProperty("logoUrl").ValueKind);
        await _app.As("tok-admin").GetAsync("/api/streaming/services");
        Assert.Single(Up.CallsTo(HttpMethod.Get, Tmdb + "/watch/providers/movie"));
    }

    [Fact]
    public async Task Services_catalogue_needs_tmdb()
    {
        using var app = new TerminalApp();
        Assert.Equal(HttpStatusCode.NotImplemented, (await app.As("tok-admin").GetAsync("/api/streaming/services")).StatusCode);
    }

    [Fact]
    public async Task Resolver_follows_the_tmdb_redirect_to_the_film_page()
    {
        Redirect(Lb + "/tmdb/550/", "/film/fight-club/");
        Html(Lb + "/film/fight-club/", LbHtml.Film(550, "movie", "Fight Club", 1999, "4.27"));
        // An unknown id: Letterboxd answers 200 with an import page, no redirect.
        Html(Lb + "/tmdb/404404/", "<html><title>TMDB Import Result</title></html>");
        // A redirect to another movie's page (a TV id would land on the movie with the same number).
        Redirect(Lb + "/tmdb/1396/", Lb + "/film/mirror/");
        Html(Lb + "/film/mirror/", LbHtml.Film(1398, "movie", "Mirror", 1975, "4.2"));

        Assert.Equal(4, Ratings.Enqueue([("movie", 550), ("movie", 404404), ("movie", 1396), ("series", 1396)]));
        await Ratings.DrainAsync(CancellationToken.None);
        Assert.Equal(0, Ratings.Pending);

        var found = Store.GetLetterboxdRatings([("movie", 550), ("movie", 404404), ("movie", 1396), ("series", 1396)]);
        Assert.Equal(new LetterboxdRatingRow("fight-club", 4.27, false, found[("movie", 550)].FetchedAt), found[("movie", 550)]);
        Assert.True(found[("movie", 404404)].Missing);
        Assert.True(found[("movie", 1396)].Missing);
        Assert.True(found[("series", 1396)].Missing);
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Lb + "/tmdb/1396/?")); // never a tv request
        Assert.Single(Up.CallsTo(HttpMethod.Get, Lb + "/tmdb/1396/")); // the movie only
        Assert.All(Up.Calls.Where(c => c.Url.StartsWith(Lb, StringComparison.Ordinal)), c => Assert.Null(c.ApiKey));

        // Fresh answers are not asked again, missing ones included.
        var calls = Up.Calls.Count;
        Ratings.Lookup([("movie", 550), ("movie", 404404), ("series", 1396)]);
        await Ratings.DrainAsync(CancellationToken.None);
        Assert.Equal(calls, Up.Calls.Count);
    }

    [Fact]
    public async Task Resolver_failures_store_nothing_and_pause_after_three()
    {
        Up.Status(HttpMethod.Get, Lb + "/tmdb/*", HttpStatusCode.ServiceUnavailable);
        Ratings.Enqueue([("movie", 1), ("movie", 2), ("movie", 3), ("movie", 4)]);
        await Ratings.DrainAsync(CancellationToken.None);
        Assert.Empty(Store.GetLetterboxdRatings([("movie", 1), ("movie", 2), ("movie", 3)]));
        Assert.Equal(1, Ratings.Pending); // paused with one left
        Assert.Equal(3, Up.CallsTo(HttpMethod.Get, Lb + "/tmdb/").Count());
    }

    [Fact]
    public async Task Lookup_is_cache_first_and_queues_misses()
    {
        await Services("[8]");
        Store.SetLetterboxdRating("movie", 550, new LetterboxdRatingRow("fight-club", 4.27, false, DateTimeOffset.UtcNow));
        Store.SetTitleProviders("movie", 550, [new WatchProvider(8, "Netflix", null, "stream")], DateTimeOffset.UtcNow);
        Up.Get(K("/tv/1396/watch/providers"), """{"results":{"AR":{"flatrate":[{"provider_id":8,"provider_name":"Netflix","display_priority":1}]}}}""");
        Redirect(Lb + "/tmdb/603/", "/film/the-matrix/");
        Html(Lb + "/film/the-matrix/", LbHtml.Film(603, "movie", "The Matrix", 1999, "4.2"));
        Up.Get(K("/movie/603/watch/providers"), """{"results":{}}""");

        var body = """{"items":[{"kind":"movie","tmdbId":550},{"kind":"series","tmdbId":1396},{"kind":"movie","tmdbId":603}]}""";
        var first = (await Body(await _app.As("tok-alice").PostAsync("/api/titles/lookup", Json(body)))).EnumerateArray().ToList();
        Assert.Equal(3, first.Count);
        Assert.Equal("movie", first[0].GetProperty("kind").GetString());
        Assert.Equal(550, first[0].GetProperty("tmdbId").GetInt32());
        Assert.Equal(4.27, first[0].GetProperty("letterboxdRating").GetDouble());
        Assert.Equal(["Netflix"], first[0].GetProperty("streamingOn").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal(JsonValueKind.Null, first[2].GetProperty("letterboxdRating").ValueKind); // not known yet: queued
        Assert.Equal(0, first[1].GetProperty("streamingOn").GetArrayLength()); // providers fetched in the background

        await Ratings.DrainAsync(CancellationToken.None);
        JsonElement[] again = [];
        for (var i = 0; i < 100; i++)
        {
            again = (await Body(await _app.As("tok-alice").PostAsync("/api/titles/lookup", Json(body)))).EnumerateArray().ToArray();
            if (again[1].GetProperty("streamingOn").GetArrayLength() > 0) break;
            await Task.Delay(20);
        }
        Assert.Equal(4.2, again[2].GetProperty("letterboxdRating").GetDouble());
        Assert.Equal(["Netflix"], again[1].GetProperty("streamingOn").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal(JsonValueKind.Null, again[1].GetProperty("letterboxdRating").ValueKind); // series: no Letterboxd TV route
        Assert.Single(Up.CallsTo(HttpMethod.Get, Tmdb + "/tv/1396/watch/providers"));
    }

    [Fact]
    public async Task Lookup_fills_tmdbRating_in_the_background_and_persists_it()
    {
        Up.Get(K("/movie/550"), """{"vote_average":8.4379,"original_language":"EN"}""");
        Up.Get(K("/tv/1396"), """{"vote_average":0,"original_language":"en"}""");
        var body = """{"items":[{"kind":"movie","tmdbId":550},{"kind":"series","tmdbId":1396}]}""";
        var first = (await Body(await _app.As("tok-alice").PostAsync("/api/titles/lookup", Json(body)))).EnumerateArray().ToArray();
        Assert.Equal(JsonValueKind.Null, first[0].GetProperty("tmdbRating").ValueKind); // unknown: fetched in the background
        JsonElement[] again = [];
        for (var i = 0; i < 100; i++)
        {
            again = (await Body(await _app.As("tok-alice").PostAsync("/api/titles/lookup", Json(body)))).EnumerateArray().ToArray();
            if (again[0].GetProperty("tmdbRating").ValueKind == JsonValueKind.Number) break;
            await Task.Delay(20);
        }
        Assert.Equal(8.4, again[0].GetProperty("tmdbRating").GetDouble());
        Assert.Equal(JsonValueKind.Null, again[1].GetProperty("tmdbRating").ValueKind); // 0 votes = no rating, still cached
        for (var i = 0; i < 100 && !Store.GetTitleTmdb("series", 1396, DateTimeOffset.UtcNow - RequestService.VoteTtl).Known; i++) await Task.Delay(20);
        // The answer can come from memory before the SQLite write lands: wait for the movie row too.
        for (var i = 0; i < 100 && !Store.GetTitleTmdb("movie", 550, DateTimeOffset.UtcNow - RequestService.VoteTtl).Known; i++) await Task.Delay(20);
        Assert.Single(Up.CallsTo(HttpMethod.Get, Tmdb + "/movie/550"));

        // Persisted: the SQLite row answers within the TTL, and a stale cut-off ignores it.
        var row = Store.GetTitleTmdb("movie", 550, DateTimeOffset.UtcNow - RequestService.VoteTtl);
        Assert.Equal((true, 8.4, "en"), (row.Known, row.Vote, row.Language));
        Assert.True(Store.GetTitleTmdb("series", 1396, DateTimeOffset.UtcNow - RequestService.VoteTtl).Known);
        Assert.False(Store.GetTitleTmdb("movie", 550, DateTimeOffset.UtcNow.AddMinutes(1)).Known);
    }

    [Fact]
    public async Task Lookup_uses_a_stored_tmdb_rating_without_asking_tmdb()
    {
        Store.SetTitleTmdb("movie", 603, 8.2, "en", DateTimeOffset.UtcNow);
        var body = """{"items":[{"kind":"movie","tmdbId":603}]}""";
        var item = (await Body(await _app.As("tok-alice").PostAsync("/api/titles/lookup", Json(body)))).EnumerateArray().Single();
        Assert.Equal(8.2, item.GetProperty("tmdbRating").GetDouble());
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Tmdb + "/movie/603"));
    }

    [Theory]
    [InlineData("""{"items":[{"kind":"episode","tmdbId":1}]}""")]
    [InlineData("""{"items":[{"kind":"movie","tmdbId":0}]}""")]
    [InlineData("""{"items":[{"kind":"movie"}]}""")]
    [InlineData("""{}""")]
    public async Task Lookup_validates(string body) =>
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").PostAsync("/api/titles/lookup", Json(body))).StatusCode);

    [Fact]
    public async Task Lookup_takes_at_most_200_and_needs_a_user()
    {
        var items = string.Join(",", Enumerable.Range(1, 201).Select(i => $$"""{"kind":"movie","tmdbId":{{i}}}"""));
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").PostAsync("/api/titles/lookup", Json($$"""{"items":[{{items}}]}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.As(null).PostAsync("/api/titles/lookup", Json("""{"items":[]}"""))).StatusCode);
    }

    [Fact]
    public async Task Title_info_for_movies_and_series()
    {
        await Services("[8]");
        Up.Get(K("/movie/550/watch/providers"), """{"results":{"AR":{"flatrate":[{"provider_id":8,"provider_name":"Netflix","logo_path":"/n.jpg","display_priority":1}],"free":[{"provider_id":300,"provider_name":"Pluto TV","display_priority":1}]}}}""");
        Up.Get(K("/movie/550"), """{"id":550,"vote_average":8.438,"original_language":"en"}""");
        Up.Get(K("/tv/209867/watch/providers"), """{"results":{}}""");
        Up.Get(K("/tv/209867"), """{"id":209867,"vote_average":8.8,"original_language":"ja"}""");
        Store.SetLetterboxdRating("movie", 550, new LetterboxdRatingRow("fight-club", 4.27, false, DateTimeOffset.UtcNow));

        var movie = await Body(await _app.As("tok-alice").GetAsync("/api/titles/movie/550"));
        Assert.Equal(8.4, movie.GetProperty("tmdbRating").GetDouble());
        Assert.Equal("en", movie.GetProperty("originalLanguage").GetString());
        Assert.Equal(4.27, movie.GetProperty("letterboxdRating").GetDouble());
        Assert.Equal("https://letterboxd.com/film/fight-club/", movie.GetProperty("letterboxdUri").GetString());
        Assert.Equal(["Netflix"], movie.GetProperty("streamingOn").EnumerateArray().Select(x => x.GetString()));
        var providers = movie.GetProperty("providers").EnumerateArray().ToList();
        Assert.Equal([8, 300], providers.Select(p => p.GetProperty("id").GetInt32()));
        Assert.Equal("stream", providers[0].GetProperty("kind").GetString());

        var series = await Body(await _app.As("tok-alice").GetAsync("/api/titles/series/209867"));
        Assert.Equal("ja", series.GetProperty("originalLanguage").GetString());
        Assert.Equal(8.8, series.GetProperty("tmdbRating").GetDouble());
        Assert.Equal(JsonValueKind.Null, series.GetProperty("providers").ValueKind);
        Assert.Equal(JsonValueKind.Null, series.GetProperty("letterboxdRating").ValueKind);
        Assert.Equal(JsonValueKind.Null, series.GetProperty("letterboxdUri").ValueKind);
        Assert.Equal(0, series.GetProperty("streamingOn").GetArrayLength());

        // Cached: a second call asks TMDB nothing.
        var calls = Up.CallsTo(HttpMethod.Get, Tmdb).Count();
        await _app.As("tok-alice").GetAsync("/api/titles/series/209867");
        await _app.As("tok-alice").GetAsync("/api/titles/movie/550");
        Assert.Equal(calls, Up.CallsTo(HttpMethod.Get, Tmdb).Count());

        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").GetAsync("/api/titles/show/1")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").GetAsync("/api/titles/movie/0")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.As(null).GetAsync("/api/titles/movie/550")).StatusCode);
    }

    [Fact]
    public async Task Title_info_without_tmdb_is_nulls()
    {
        using var app = new TerminalApp();
        var info = await Body(await app.As("tok-alice").GetAsync("/api/titles/movie/550"));
        Assert.Equal(JsonValueKind.Null, info.GetProperty("tmdbRating").ValueKind);
        Assert.Equal(JsonValueKind.Null, info.GetProperty("originalLanguage").ValueKind);
        Assert.Equal(JsonValueKind.Null, info.GetProperty("providers").ValueKind);
        Assert.Empty(app.Upstream.CallsTo(HttpMethod.Get, Tmdb));
    }

    [Fact]
    public async Task Radarr_feed_drops_movies_on_our_services_once_known()
    {
        Store.UpsertLetterboxdFilm(new LetterboxdFilmInfo("on-netflix", 10, "movie", "On Netflix", 2001, 3.0, null, "tt10"));
        Store.UpsertLetterboxdFilm(new LetterboxdFilmInfo("elsewhere", 20, "movie", "Elsewhere", 2002, 3.0, null, "tt20"));
        Store.UpsertLetterboxdFilm(new LetterboxdFilmInfo("unknown", 30, "movie", "Unknown", 2003, 3.0, null, "tt30"));
        Store.ReplaceLetterboxdMembership(list: true, ["on-netflix", "elsewhere", "unknown"]);
        Store.SetTitleProviders("movie", 10, [new WatchProvider(8, "Netflix", null, "stream")], DateTimeOffset.UtcNow);
        Store.SetTitleProviders("movie", 20, [new WatchProvider(337, "Disney Plus", null, "stream")], DateTimeOffset.UtcNow);
        var gate = new TaskCompletionSource();
        Up.On(HttpMethod.Get, K("/movie/30/watch/providers"), _ =>
        {
            gate.Task.Wait(TimeSpan.FromSeconds(5)); // the background fetch is held until the feed has answered
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"results":{"AR":{"flatrate":[{"provider_id":8,"provider_name":"Netflix"}]}}}""", Encoding.UTF8, "application/json"),
            };
        });
        var url = LetterboxdEndpoints.FeedPath + "?token=" + Store.GetOrCreateLetterboxdFeedToken();
        var radarr = _app.CreateClient();

        // No services picked: everything stays.
        Assert.Equal([10, 20, 30], (await Body(await radarr.GetAsync(url))).EnumerateArray().Select(i => i.GetProperty("id").GetInt32()));

        await Services("[8]");
        Assert.Equal([20, 30], (await Body(await radarr.GetAsync(url))).EnumerateArray().Select(i => i.GetProperty("id").GetInt32()));
        gate.SetResult();
        for (var i = 0; i < 200 && !Store.GetTitleProviders("movie", 30, DateTimeOffset.UtcNow.AddHours(-1)).Known; i++) await Task.Delay(20);
        Assert.Equal([20], (await Body(await radarr.GetAsync(url))).EnumerateArray().Select(i => i.GetProperty("id").GetInt32()));

        var status = await Body(await _app.As("tok-admin").GetAsync("/api/letterboxd/status"));
        Assert.Equal(2, status.GetProperty("skippedStreaming").GetInt32());
    }
}
