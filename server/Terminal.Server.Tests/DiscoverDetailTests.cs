using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Terminal.Server;

namespace Terminal.Server.Tests;

/// <summary>Pure queue-to-progress mapping and the downloads list.</summary>
public class ProgressMapTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 22, 12, 0, 0, TimeSpan.Zero);

    private static ArrQueueRecord Rec(string status, string? tracked = "ok", string? state = "downloading", double? size = 1000, double? left = 580,
        string? timeleft = "00:12:00", int id = 1, int? movieId = 7, int? seriesId = null, int? episodeId = null, string? downloadId = null,
        string? error = null, List<ArrStatusMessage>? messages = null) => new()
    {
        Id = id, Status = status, TrackedDownloadStatus = tracked, TrackedDownloadState = state, Size = size, Sizeleft = left, Timeleft = timeleft,
        MovieId = movieId, SeriesId = seriesId, EpisodeId = episodeId, DownloadId = downloadId, ErrorMessage = error, StatusMessages = messages,
    };

    [Theory]
    [InlineData("00:12:34", 754L)]
    [InlineData("1.02:03:04", 93784L)]
    [InlineData("00:00:00", 0L)]
    [InlineData(null, null)]
    [InlineData("", null)]
    [InlineData("12", null)]
    [InlineData("-00:01:00", null)]
    [InlineData("soon", null)]
    public void Time_left_parses(string? s, long? seconds) => Assert.Equal(seconds, ProgressMap.ParseTimeLeft(s));

    [Theory]
    [InlineData(30L, "under a minute")]
    [InlineData(720L, "12 min")]
    [InlineData(3600L, "1 h")]
    [InlineData(3900L, "1 h 5 min")]
    [InlineData(93784L, "1 d 2 h")]
    public void Eta_formats(long s, string text) => Assert.Equal(text, ProgressMap.FormatEta(s));

    [Theory]
    [InlineData("downloading", "ok", "downloading", "00:12:00", "downloading")]
    [InlineData("downloading", "warning", "downloading", null, "stalled")]
    [InlineData("downloading", "warning", "downloading", "00:12:00", "downloading")]
    [InlineData("warning", "warning", "downloading", null, "stalled")]
    [InlineData("queued", "ok", "downloading", null, "queued")]
    [InlineData("paused", "ok", "downloading", null, "queued")]
    [InlineData("delay", "ok", "downloading", null, "queued")]
    [InlineData("completed", "ok", "downloading", null, "importing")]
    [InlineData("completed", "ok", "importPending", null, "importing")]
    [InlineData("downloading", "ok", "importing", null, "importing")]
    [InlineData("failed", "ok", "downloading", null, "failed")]
    [InlineData("completed", "error", "importPending", null, "failed")]
    [InlineData("completed", "ok", "failedPending", null, "failed")]
    [InlineData("unknown", "ok", null, null, "queued")]
    public void Status_table(string status, string tracked, string? state, string? timeleft, string expected) =>
        Assert.Equal(expected, ProgressMap.StatusOf(Rec(status, tracked, state, timeleft: timeleft)));

    [Fact]
    public void Downloading_record_has_percent_eta_and_message()
    {
        var p = ProgressMap.FromRecord(Rec("downloading"));
        Assert.Equal(new DownloadProgress("downloading", 42, 720, 1000, 580, "Downloading 42% · 12 min left", null), p);
        Assert.Equal(42.5, ProgressMap.Percent(1000, 575));
        Assert.Equal(100, ProgressMap.Percent(1000, -5));
        Assert.Null(ProgressMap.Percent(0, 0));
    }

    [Fact]
    public void Warning_texts_build_stalled_failed_and_import_messages()
    {
        var stalled = ProgressMap.FromRecord(Rec("downloading", "warning", timeleft: null,
            messages: [new ArrStatusMessage { Title = "x", Messages = ["The download is stalled with no connections"] }, new ArrStatusMessage { Title = "Only a title" }]));
        Assert.Equal("stalled", stalled.Status);
        Assert.Null(stalled.EtaSeconds);
        Assert.Equal("Stalled: The download is stalled with no connections; Only a title", stalled.Message);
        Assert.Equal("Stalled: no progress", ProgressMap.FromRecord(Rec("warning", timeleft: null)).Message);

        var failed = ProgressMap.FromRecord(Rec("failed", error: "Unpacking failed"));
        Assert.Equal(("failed", "Failed: Unpacking failed"), (failed.Status, failed.Message));
        Assert.Equal("Download failed", ProgressMap.FromRecord(Rec("failed")).Message);

        Assert.Equal("Importing", ProgressMap.FromRecord(Rec("completed", state: "importPending")).Message);
        Assert.Equal("Import needs attention: No files found are eligible for import",
            ProgressMap.FromRecord(Rec("completed", "warning", "importPending",
                messages: [new ArrStatusMessage { Messages = ["No files found are eligible for import"] }])).Message);
        Assert.Equal("Paused in the download client", ProgressMap.FromRecord(Rec("paused")).Message);
        Assert.Equal("In the download queue", ProgressMap.FromRecord(Rec("queued", size: 0, left: 0, timeleft: null)).Message);
    }

    [Fact]
    public void Series_aggregates_once_per_download()
    {
        var records = new List<ArrQueueRecord>
        {
            // A season pack: two episode records repeat the same download's size.
            Rec("downloading", id: 1, movieId: null, seriesId: 5, episodeId: 51, downloadId: "D1", size: 1000, left: 500, timeleft: "00:10:00"),
            Rec("downloading", id: 2, movieId: null, seriesId: 5, episodeId: 52, downloadId: "D1", size: 1000, left: 500, timeleft: "00:10:00"),
            Rec("queued", id: 3, movieId: null, seriesId: 5, episodeId: 53, downloadId: "D2", size: 1000, left: 1000, timeleft: null),
        };
        var p = ProgressMap.Aggregate(records, series: true)!;
        Assert.Equal("downloading", p.Status);
        Assert.Equal(2000, p.SizeBytes);
        Assert.Equal(1500, p.LeftBytes);
        Assert.Equal(25, p.Percent);
        Assert.Equal(600, p.EtaSeconds);
        Assert.Equal(3, p.Episodes);
        Assert.Equal("Downloading 3 episodes 25% · 10 min left", p.Message);

        var worse = ProgressMap.Aggregate([Rec("failed", id: 1, seriesId: 5, episodeId: 1), Rec("queued", id: 2, seriesId: 5, episodeId: 2)], true)!;
        Assert.Equal("queued", worse.Status); // most advanced active status wins
        Assert.Null(ProgressMap.Aggregate([], true));
    }

    [Fact]
    public void Missing_is_waiting_or_searching()
    {
        var future = new ArrMedia { Id = 1, IsAvailable = false, InCinemas = Now.AddDays(-10), DigitalRelease = new DateTimeOffset(2026, 12, 5, 0, 0, 0, TimeSpan.Zero) };
        Assert.Equal(new DownloadProgress("waiting", null, null, null, null, "Waiting for release (digital Dec 5, 2026)", null), ProgressMap.Missing("movie", future, Now));
        Assert.Equal("Waiting for release (in cinemas)", ProgressMap.Missing("movie", new ArrMedia { IsAvailable = false, InCinemas = Now.AddDays(-3) }, Now).Message);
        Assert.Equal("Waiting for release (in cinemas Jan 2, 2027)",
            ProgressMap.Missing("movie", new ArrMedia { IsAvailable = false, InCinemas = new DateTimeOffset(2027, 1, 2, 0, 0, 0, TimeSpan.Zero) }, Now).Message);
        Assert.Equal("Waiting for release", ProgressMap.Missing("movie", new ArrMedia { IsAvailable = false }, Now).Message);
        Assert.Equal(("searching", "Looking for a release"), Pair(ProgressMap.Missing("movie", new ArrMedia { IsAvailable = true }, Now)));
        Assert.Equal(("searching", "Looking for a release"), Pair(ProgressMap.Missing("series", new ArrMedia(), Now)));
        Assert.Equal(("waiting", "Not monitored in Sonarr"), Pair(ProgressMap.Missing("series", new ArrMedia { Monitored = false }, Now)));
    }

    private static (string, string?) Pair(DownloadProgress p) => (p.Status, p.Message);

    [Fact]
    public void Rating_fields_come_from_arr_and_tmdb_data()
    {
        var movie = new ArrMedia { Id = 1, Title = "M", TmdbId = 5, Ratings = new ArrRatings { Tmdb = new ArrRating { Value = 7.84 }, Value = 1 } };
        Assert.Equal(7.8, DiscoverMap.FromRadarr(movie).TmdbRating);
        Assert.Null(DiscoverMap.FromRadarr(new ArrMedia { Title = "M", Ratings = new ArrRatings { Tmdb = new ArrRating { Value = 0 } } }).TmdbRating);
        Assert.Equal(8.2, DiscoverMap.FromSonarr(new ArrMedia { Title = "S", Ratings = new ArrRatings { Value = 8.15 } }).TmdbRating);
        Assert.Null(DiscoverMap.FromSonarr(new ArrMedia { Title = "S" }).TmdbRating);
        Assert.Equal(6.7, DiscoverMap.FromTmdb(new TmdbItem { Id = 9, Title = "T", VoteAverage = 6.66 }, "movie", []).TmdbRating);
        Assert.Null(DiscoverMap.FromTmdb(new TmdbItem { Id = 9, Title = "T" }, "movie", []).TmdbRating);
    }

    [Fact]
    public void For_only_titles_in_arr_without_files()
    {
        Assert.Null(ProgressMap.For("movie", new ArrMedia { Id = 0 }, [], Now));
        Assert.Null(ProgressMap.For("movie", new ArrMedia { Id = 7, HasFile = true }, [Rec("downloading")], Now));
        Assert.Null(ProgressMap.For("series", new ArrMedia { Id = 5, Statistics = new ArrStatistics { EpisodeFileCount = 2 } }, [], Now));
        Assert.Equal("downloading", ProgressMap.For("movie", new ArrMedia { Id = 7 }, [Rec("downloading"), Rec("queued", movieId: 8)], Now)!.Status);
        Assert.Equal("searching", ProgressMap.For("movie", new ArrMedia { Id = 9 }, [Rec("downloading")], Now)!.Status);
    }

    [Fact]
    public void Downloads_take_queue_and_recent_missing_titles()
    {
        var library = new List<ArrMedia>
        {
            new() { Id = 1, Title = "Queued old", TmdbId = 1, Added = Now.AddDays(-30) },
            new() { Id = 2, Title = "Searching", TmdbId = 2, Added = Now.AddDays(-3), Monitored = true },
            new() { Id = 3, Title = "Too old", TmdbId = 3, Added = Now.AddDays(-20), Monitored = true },
            new() { Id = 4, Title = "Done", TmdbId = 4, Added = Now.AddDays(-1), HasFile = true },
            new() { Id = 5, Title = "Unmonitored", TmdbId = 5, Added = Now.AddDays(-1), Monitored = false },
            new() { Id = 6, Title = "Upcoming", TmdbId = 6, Added = Now.AddDays(-2), IsAvailable = false },
            new() { Id = 7, Title = "Upgrade", TmdbId = 7, Added = Now.AddDays(-100), HasFile = true },
            new() { Id = 8, Title = "Old upcoming", TmdbId = 8, Added = Now.AddDays(-200), Monitored = true, IsAvailable = false },
            new() { Id = 9, Title = "Old upcoming unmonitored", TmdbId = 9, Added = Now.AddDays(-200), Monitored = false, IsAvailable = false },
            new() { Id = 10, Title = "Old released", TmdbId = 10, Added = Now.AddDays(-200), Monitored = true, IsAvailable = true },
        };
        var list = ProgressMap.Downloads("movie", library, [Rec("downloading", movieId: 1), Rec("queued", id: 2, movieId: 7)], Now);
        Assert.Equal(["Queued old", "Searching", "Upcoming", "Upgrade", "Old upcoming"], list.Select(x => x.Item.Title));
        Assert.Equal("waiting", list[4].Item.Progress!.Status);
        Assert.Equal("Waiting for release", list[4].Item.Progress!.Message);
        // Series have no release wait: an old monitored series without files stays out.
        Assert.Empty(ProgressMap.Downloads("series", [new ArrMedia { Id = 1, Title = "Old", Added = Now.AddDays(-200), Monitored = true, IsAvailable = false }], [], Now));
        Assert.Equal("downloading", list[0].Item.State);
        Assert.Equal("downloading", list[0].Item.Progress!.Status);
        Assert.Equal("searching", list[1].Item.Progress!.Status);
        Assert.Equal("waiting", list[2].Item.Progress!.Status);
        Assert.Equal(("available", "queued"), (list[3].Item.State, list[3].Item.Progress!.Status));
        Assert.Equal(Now.AddDays(-3), list[1].Added);
    }
}

/// <summary>Pure detail mapping and anime detection.</summary>
public class DetailMapTests
{
    [Theory]
    [InlineData(new[] { "Anime" }, null, null, true)]
    [InlineData(new[] { "animation" }, "Japanese", null, true)]
    [InlineData(new[] { "Animation" }, "ja", null, true)]
    [InlineData(new[] { "Animation" }, "English", null, false)]
    [InlineData(new[] { "Drama" }, "Japanese", null, false)]
    [InlineData(new string[0], null, "anime", true)]
    [InlineData(new string[0], null, "standard", false)]
    public void Anime_detection(string[] genres, string? language, string? seriesType, bool anime) =>
        Assert.Equal(anime, DiscoverMap.IsAnime(genres, language, seriesType));

    [Fact]
    public void Anime_from_tmdb_and_lookups()
    {
        Assert.True(DiscoverMap.IsAnime(new TmdbItem { GenreIds = [16, 10759], OriginCountry = ["JP"] }));
        Assert.True(DiscoverMap.IsAnime(new TmdbItem { GenreIds = [16], OriginalLanguage = "ja" }));
        Assert.False(DiscoverMap.IsAnime(new TmdbItem { GenreIds = [16], OriginalLanguage = "en", OriginCountry = ["US"] }));
        Assert.False(DiscoverMap.IsAnime(new TmdbItem { GenreIds = [18], OriginalLanguage = "ja" }));
        Assert.True(DiscoverMap.IsAnime(JsonNode.Parse("""{"genres":["Animation","Fantasy"],"originalLanguage":{"id":8,"name":"Japanese"}}""")!.AsObject()));
        Assert.True(DiscoverMap.FromSonarr(new ArrMedia { Title = "X", SeriesType = "anime" }).Anime);
        Assert.False(DiscoverMap.FromRadarr(new ArrMedia { Title = "X", Genres = ["Animation"], OriginalLanguage = new ArrLanguage { Name = "English" } }).Anime);
    }

    [Fact]
    public void Series_body_is_anime_when_detected()
    {
        var lookup = JsonNode.Parse("""{"title":"Frieren","tvdbId":1,"seriesType":"standard","genres":["Anime"]}""")!.AsObject();
        Assert.Equal("anime", DiscoverMap.Str(DiscoverMap.SeriesBody(lookup, 1, "/tv")["seriesType"]));
    }

    [Theory]
    [InlineData("2021-09-15T00:00:00Z", "2021-09-15")]
    [InlineData("2021-09-15", "2021-09-15")]
    [InlineData("0001-01-01T00:00:00Z", null)]
    [InlineData("", null)]
    [InlineData("soon", null)]
    public void Iso_date(string s, string? expected) => Assert.Equal(expected, DetailMap.IsoDate(s));

    [Fact]
    public void Radarr_parts()
    {
        var m = JsonNode.Parse("""
            {"title":"Dune","genres":["Science Fiction","Adventure"],"runtime":155,"certification":"PG-13","studio":"Legendary",
             "status":"released","inCinemas":"2021-09-15T00:00:00Z","youTubeTrailerId":"n9xhJrPXop4","overview":"Spice.",
             "ratings":{"imdb":{"value":8.04},"tmdb":{"value":7.789}},
             "images":[{"coverType":"fanart","remoteUrl":"https://image.tmdb.org/t/p/original/fan.jpg"}]}
            """)!.AsObject();
        var p = DetailMap.FromRadarr(m);
        Assert.Equal("https://image.tmdb.org/t/p/w1280/fan.jpg", p.Backdrop);
        Assert.Equal(["Science Fiction", "Adventure"], p.Genres);
        Assert.Equal(155, p.Runtime);
        Assert.Equal(7.8, p.Rating);
        Assert.Equal("PG-13", p.Certification);
        Assert.Equal("Legendary", p.Studio);
        Assert.Equal("Released", p.Status);
        Assert.Equal("2021-09-15", p.ReleaseDate);
        Assert.Equal([new TrailerRef("Trailer", "n9xhJrPXop4")], p.Trailers);
        Assert.Equal(6.5, DetailMap.FromRadarr(JsonNode.Parse("""{"ratings":{"votes":3,"value":6.5}}""")!.AsObject()).Rating); // Radarr v3
    }

    [Fact]
    public void Sonarr_parts()
    {
        var s = JsonNode.Parse("""
            {"title":"Frieren","network":"NTV","runtime":24,"status":"continuing","firstAired":"2023-09-29T00:00:00Z","ratings":{"value":8.9},
             "seasons":[{"seasonNumber":0},{"seasonNumber":1},{"seasonNumber":2}],"seriesType":"anime"}
            """)!.AsObject();
        var p = DetailMap.FromSonarr(s);
        Assert.Equal(("NTV", 24, "Continuing", "2023-09-29", 2, 8.9), (p.Network, p.Runtime, p.Status, p.ReleaseDate, p.SeasonCount, p.Rating));
        Assert.True(p.Anime);
        Assert.Null(p.Backdrop);
    }

    [Fact]
    public void Tmdb_trailers_official_first_and_youtube_only()
    {
        var videos = JsonNode.Parse("""
            {"results":[
              {"key":"aaaaaaaaaaa","site":"YouTube","type":"Teaser","official":true,"name":"Teaser"},
              {"key":"bbbbbbbbbbb","site":"YouTube","type":"Trailer","official":false,"name":"Fan cut"},
              {"key":"ccccccccccc","site":"Vimeo","type":"Trailer","official":true},
              {"key":"ddddddddddd","site":"YouTube","type":"Featurette","official":true},
              {"key":"eeeeeeeeeee","site":"YouTube","type":"Trailer","official":true,"name":"Official Trailer"},
              {"key":"bad","site":"YouTube","type":"Trailer"}]}
            """);
        Assert.Equal(["eeeeeeeeeee", "aaaaaaaaaaa", "bbbbbbbbbbb"], DetailMap.TmdbTrailers(videos).Select(t => t.YoutubeId));
        Assert.Empty(DetailMap.TmdbTrailers(null));
    }

    [Fact]
    public void Cast_from_movie_credits_and_tv_aggregate_credits()
    {
        var movie = DetailMap.Cast(JsonNode.Parse("""
            {"cast":[{"name":"B","character":"Chani","order":1,"profile_path":"/b.jpg"},{"name":"A","character":"Paul","order":0,"profile_path":null},{"character":"Nobody"}]}
            """));
        Assert.Equal([new CastMember("A", "Paul", null), new CastMember("B", "Chani", "https://image.tmdb.org/t/p/w185/b.jpg")], movie);
        var tv = DetailMap.Cast(JsonNode.Parse("""{"cast":[{"name":"Atsumi Tanezaki","roles":[{"character":"Frieren","episode_count":28}],"order":0}]}"""));
        Assert.Equal("Frieren", Assert.Single(tv).Character);
        var many = new JsonArray(Enumerable.Range(0, 30).Select(i => (JsonNode)new JsonObject { ["name"] = "P" + i, ["order"] = i }).ToArray());
        Assert.Equal(DetailMap.MaxCast, DetailMap.Cast(new JsonObject { ["cast"] = many }).Count);
    }

    [Fact]
    public void Compose_prefers_arr_facts_tmdb_extras_and_falls_back_to_youtube()
    {
        var item = new DiscoverItem("movie", "Dune", 2021, null, "https://p", 438631, null, "none");
        var arr = DetailParts.Empty with { Genres = ["Sci-Fi"], Runtime = 155, Backdrop = "https://arr/fan.jpg", Trailers = [new TrailerRef("Trailer", "n9xhJrPXop4")] };
        var tmdb = DetailParts.Empty with
        {
            Genres = ["Science Fiction"], Runtime = 156, Rating = 7.8, Backdrop = "https://image.tmdb.org/t/p/w1280/b.jpg", Overview = "From TMDB",
            Trailers = [new TrailerRef("Official", "eeeeeeeeeee"), new TrailerRef("Dup", "n9xhJrPXop4")], Cast = [new CastMember("A", "Paul", null)],
        };
        var d = DetailMap.Compose(item, arr, tmdb, null);
        Assert.Equal(["Sci-Fi"], d.Genres);
        Assert.Equal(155, d.RuntimeMinutes);
        Assert.Equal(7.8, d.Rating);
        Assert.Equal("https://image.tmdb.org/t/p/w1280/b.jpg", d.BackdropUrl);
        Assert.Equal("From TMDB", d.Overview);
        Assert.Equal(["eeeeeeeeeee", "n9xhJrPXop4"], d.Trailers.Select(t => t.YoutubeId));
        Assert.Single(d.Cast);

        var bare = DetailMap.Compose(item, DetailParts.Empty, null, new TrailerRef("Dune trailer", "zzzzzzzzzzz"));
        Assert.Equal("zzzzzzzzzzz", Assert.Single(bare.Trailers).YoutubeId);
        Assert.Empty(bare.Cast);
        Assert.Empty(bare.Genres);
        Assert.Null(bare.BackdropUrl);
    }

    [Fact]
    public void Seasons_merge_sonarr_numbers_with_tmdb_details()
    {
        var tmdb = DetailMap.TmdbSeasons(JsonNode.Parse("""
            [{"season_number":0,"episode_count":3,"name":"Specials"},{"season_number":1,"episode_count":28,"name":"Season 1"},
             {"season_number":3,"episode_count":0,"name":"Season 3"}]
            """));
        Assert.Equal([1, 3], tmdb.Select(s => s.Number));
        var merged = DetailMap.Seasons([3, 0, 2, 1, 1], tmdb);
        Assert.Equal([new SeasonInfo(1, 28, "Season 1"), new SeasonInfo(2, null, null), new SeasonInfo(3, null, "Season 3")], merged);
        Assert.Equal([new SeasonInfo(1, null, null)], DetailMap.Seasons([0, 1], null));
        Assert.Empty(DetailMap.Seasons([0], tmdb));
        Assert.Equal([2, 5], DetailMap.LookupSeasonNumbers(JsonNode.Parse("""{"seasons":[{"seasonNumber":5},{"seasonNumber":0},{"seasonNumber":2}]}""")!.AsObject()));

        var item = new DiscoverItem("series", "Frieren", 2023, null, null, 1, 2, "none");
        var d = DetailMap.Compose(item, DetailParts.Empty, DetailParts.Empty with { TmdbSeasons = tmdb }, null, [0, 1, 2]);
        Assert.Equal([1, 2], d.Seasons!.Select(s => s.Number));
        Assert.Equal(28, d.Seasons![0].Episodes);
        var movie = DetailMap.Compose(new DiscoverItem("movie", "Dune", 2021, null, null, 1, null, "none"), DetailParts.Empty, null, null);
        Assert.Empty(movie.Seasons!);
        var fromTmdb = DetailMap.FromTmdb(JsonNode.Parse("""{"seasons":[{"season_number":1,"episode_count":8,"name":"S1"}]}""")!.AsObject(), "series");
        Assert.Equal(new SeasonInfo(1, 8, "S1"), Assert.Single(fromTmdb.TmdbSeasons!));
    }

    [Fact]
    public void Yt_trailer_pick_and_query()
    {
        Assert.Equal(new TrailerRef("Dune Trailer", "n9xhJrPXop4"),
            DetailMap.PickYtTrailer([new YtSearchResult { Id = "bad" }, new YtSearchResult { Id = "n9xhJrPXop4", Title = "Dune Trailer" }]));
        Assert.Null(DetailMap.PickYtTrailer([]));
        Assert.Equal("Dune 2021 official trailer", DetailMap.TrailerQuery("Dune", 2021));
        Assert.Equal("Dune official trailer", DetailMap.TrailerQuery("Dune", null));
    }
}

/// <summary>Progress, downloads, detail, recaps, cancel and anime through the API; Radarr, Sonarr, TMDB and yt-resolver faked.</summary>
public class DiscoverDetailApiTests : IDisposable
{
    private const string Radarr = "http://radarr.test";
    private const string Sonarr = "http://sonarr.test";
    private const string Yt = "http://yt.test";
    private const string Tmdb = RequestService.TmdbBase;
    private const string V3Key = "0123456789abcdef0123456789abcdef";
    public const string RadarrQueue = Radarr + "/api/v3/queue?page=1&pageSize=200&includeUnknownMovieItems=false";
    public const string SonarrQueue = Sonarr + "/api/v3/queue?page=1&pageSize=200&includeUnknownSeriesItems=false";

    private readonly TerminalApp _app = new(settings: new()
    {
        ["RADARR_URL"] = Radarr, ["RADARR_API_KEY"] = "radarr-key",
        ["SONARR_URL"] = Sonarr, ["SONARR_API_KEY"] = "sonarr-key",
        ["TMDB_API_KEY"] = V3Key, ["YT_RESOLVER_URL"] = Yt,
    });
    private FakeHttp Up => _app.Upstream;
    private HttpClient Admin => _app.As("tok-admin");
    public void Dispose() => _app.Dispose();

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
    private static string Ago(int days) => Iso.Format(DateTimeOffset.UtcNow.AddDays(-days));

    [Fact]
    public async Task Search_carries_progress_from_the_queue()
    {
        Up.Get(Radarr + "/api/v3/movie/lookup?term=dune", """
            [{"title":"Dune","tmdbId":438631,"id":12,"hasFile":false},{"title":"Dune 2","tmdbId":2,"id":13,"hasFile":false,"isAvailable":false},
             {"title":"Old","tmdbId":3,"id":14,"hasFile":true},{"title":"New","tmdbId":4}]
            """);
        Up.Get(Sonarr + "/api/v3/series/lookup?term=dune", "[]");
        Up.Get(RadarrQueue, """{"page":1,"totalRecords":1,"records":[{"id":900,"movieId":12,"status":"downloading","trackedDownloadStatus":"ok","trackedDownloadState":"downloading","size":2000,"sizeleft":500,"timeleft":"00:05:00"}]}""");
        var items = (await Body(await Admin.GetAsync("/api/discover/search?q=dune"))).GetProperty("items").EnumerateArray().ToList();
        var p = items[0].GetProperty("progress");
        Assert.Equal("downloading", p.GetProperty("status").GetString());
        Assert.Equal(75, p.GetProperty("percent").GetDouble());
        Assert.Equal(300, p.GetProperty("etaSeconds").GetInt64());
        Assert.Equal(2000, p.GetProperty("sizeBytes").GetInt64());
        Assert.Equal(500, p.GetProperty("leftBytes").GetInt64());
        Assert.Equal("Downloading 75% · 5 min left", p.GetProperty("message").GetString());
        Assert.Equal(JsonValueKind.Null, p.GetProperty("episodes").ValueKind);
        Assert.Equal("waiting", items[1].GetProperty("progress").GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, items[2].GetProperty("progress").ValueKind);
        Assert.Equal(JsonValueKind.Null, items[3].GetProperty("progress").ValueKind);
        Assert.False(items[0].GetProperty("anime").GetBoolean());

        // The queue is cached for a few seconds.
        await Admin.GetAsync("/api/discover/search?q=dune");
        Assert.Single(Up.CallsTo(HttpMethod.Get, Radarr + "/api/v3/queue"));
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Sonarr + "/api/v3/queue"));
    }

    [Fact]
    public async Task Downloads_lists_queue_searching_and_waiting_newest_first()
    {
        Up.Get(Radarr + "/api/v3/movie", $$"""
            [{"id":1,"title":"In queue","tmdbId":10,"added":"{{Ago(30)}}","monitored":true},
             {"id":2,"title":"Searching","tmdbId":11,"added":"{{Ago(2)}}","monitored":true,"isAvailable":true},
             {"id":3,"title":"Waiting","tmdbId":12,"added":"{{Ago(1)}}","monitored":true,"isAvailable":false},
             {"id":4,"title":"Old miss","tmdbId":13,"added":"{{Ago(15)}}","monitored":true},
             {"id":5,"title":"Have it","tmdbId":14,"added":"{{Ago(1)}}","monitored":true,"hasFile":true}]
            """);
        Up.Get(RadarrQueue, """{"records":[{"id":7,"movieId":1,"status":"queued","trackedDownloadStatus":"ok","trackedDownloadState":"downloading","size":0,"sizeleft":0}]}""");
        Up.Get(Sonarr + "/api/v3/series", $$"""
            [{"id":8,"title":"Show","tvdbId":20,"added":"{{Ago(3)}}","monitored":true,"statistics":{"episodeFileCount":0},"genres":["Anime"]}]
            """);
        Up.Get(SonarrQueue, """
            {"records":[{"id":70,"seriesId":8,"episodeId":81,"downloadId":"X","status":"downloading","trackedDownloadState":"downloading","size":100,"sizeleft":50,"timeleft":"00:01:00"},
                        {"id":71,"seriesId":8,"episodeId":82,"downloadId":"X","status":"downloading","trackedDownloadState":"downloading","size":100,"sizeleft":50,"timeleft":"00:01:00"}]}
            """);
        var res = await Admin.GetAsync("/api/discover/downloads");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var items = (await Body(res)).GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(["Waiting", "Searching", "Show", "In queue"], items.Select(i => i.GetProperty("title").GetString()));
        Assert.Equal("waiting", items[0].GetProperty("progress").GetProperty("status").GetString());
        Assert.Equal("searching", items[1].GetProperty("progress").GetProperty("status").GetString());
        var show = items[2];
        Assert.Equal("series", show.GetProperty("kind").GetString());
        Assert.True(show.GetProperty("anime").GetBoolean());
        Assert.Equal(2, show.GetProperty("progress").GetProperty("episodes").GetInt32());
        Assert.Equal(50, show.GetProperty("progress").GetProperty("percent").GetDouble());
        Assert.Equal(100, show.GetProperty("progress").GetProperty("sizeBytes").GetInt64());
        Assert.Equal("queued", items[3].GetProperty("progress").GetProperty("status").GetString());
        Assert.Equal("downloading", items[3].GetProperty("state").GetString());

        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").GetAsync("/api/discover/downloads")).StatusCode);
    }

    private void DuneInTmdb()
    {
        Up.Get(Tmdb + "/movie/438631/watch/providers?api_key=" + V3Key,
            """{"results":{"AR":{"flatrate":[{"provider_name":"HBO Max","logo_path":"/h.png","display_priority":35}],"buy":[{"provider_name":"Apple TV Store"}]}}}""");
        DuneDetails();
    }

    private void DuneDetails() => Up.Get(Tmdb + "/movie/438631?append_to_response=credits,videos&api_key=" + V3Key, """
        {"id":438631,"title":"Dune","overview":"TMDB overview","backdrop_path":"/back.jpg","vote_average":7.8,"runtime":155,"genres":[{"id":878,"name":"Science Fiction"}],
         "credits":{"cast":[{"name":"Timothée Chalamet","character":"Paul Atreides","order":0,"profile_path":"/tc.jpg"}]},
         "videos":{"results":[{"key":"n9xhJrPXop4","site":"YouTube","type":"Trailer","official":true,"name":"Official Trailer"}]}}
        """);

    [Fact]
    public async Task Detail_movie_not_in_radarr_with_tmdb()
    {
        Up.Get(Radarr + "/api/v3/movie?tmdbId=438631", "[]");
        Up.Get(Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=438631", """
            {"title":"Dune","tmdbId":438631,"year":2021,"overview":"Spice.","genres":["Science Fiction"],"runtime":155,"certification":"PG-13","studio":"Legendary",
             "status":"released","inCinemas":"2021-09-15T00:00:00Z","ratings":{"tmdb":{"value":7.79}},
             "images":[{"coverType":"poster","remoteUrl":"https://image.tmdb.org/t/p/original/p.jpg"},{"coverType":"fanart","remoteUrl":"https://image.tmdb.org/t/p/original/f.jpg"}]}
            """);
        DuneInTmdb();
        var res = await Admin.GetAsync("/api/discover/detail?kind=movie&tmdbId=438631");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var d = await Body(res);
        Assert.Equal("movie", d.GetProperty("kind").GetString());
        Assert.Equal("Dune", d.GetProperty("title").GetString());
        Assert.Equal("Spice.", d.GetProperty("overview").GetString());
        Assert.Equal("none", d.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, d.GetProperty("progress").ValueKind);
        Assert.False(d.GetProperty("anime").GetBoolean());
        Assert.Equal("https://image.tmdb.org/t/p/w342/p.jpg", d.GetProperty("posterUrl").GetString());
        Assert.Equal("https://image.tmdb.org/t/p/w1280/back.jpg", d.GetProperty("backdropUrl").GetString());
        Assert.Equal("Science Fiction", d.GetProperty("genres")[0].GetString());
        var provider = Assert.Single(d.GetProperty("providers").EnumerateArray()); // rent/buy ignored
        Assert.Equal("HBO Max", provider.GetProperty("name").GetString());
        Assert.Equal(155, d.GetProperty("runtimeMinutes").GetInt32());
        Assert.Equal(7.8, d.GetProperty("rating").GetDouble());
        Assert.Equal("PG-13", d.GetProperty("certification").GetString());
        Assert.Equal("Legendary", d.GetProperty("studio").GetString());
        Assert.Equal(JsonValueKind.Null, d.GetProperty("network").ValueKind);
        Assert.Equal(JsonValueKind.Null, d.GetProperty("seasonCount").ValueKind);
        Assert.Equal("Released", d.GetProperty("status").GetString());
        Assert.Equal("2021-09-15", d.GetProperty("releaseDate").GetString());
        var cast = d.GetProperty("cast")[0];
        Assert.Equal("Timothée Chalamet", cast.GetProperty("name").GetString());
        Assert.Equal("Paul Atreides", cast.GetProperty("character").GetString());
        Assert.Equal("https://image.tmdb.org/t/p/w185/tc.jpg", cast.GetProperty("photoUrl").GetString());
        var trailer = Assert.Single(d.GetProperty("trailers").EnumerateArray());
        Assert.Equal("n9xhJrPXop4", trailer.GetProperty("youtubeId").GetString());
        Assert.Equal("Official Trailer", trailer.GetProperty("name").GetString());
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Yt));

        // TMDB and the lookup are cached; the library check runs every time.
        await Admin.GetAsync("/api/discover/detail?kind=movie&tmdbId=438631");
        Assert.Single(Up.CallsTo(HttpMethod.Get, Tmdb + "/movie/438631?"));
        Assert.Single(Up.CallsTo(HttpMethod.Get, Tmdb + "/movie/438631/watch"));
        Assert.Single(Up.CallsTo(HttpMethod.Get, Radarr + "/api/v3/movie/lookup"));
        Assert.Equal(2, Up.CallsTo(HttpMethod.Get, Radarr + "/api/v3/movie?tmdbId=438631").Count());
    }

    [Fact]
    public async Task Detail_movie_in_radarr_has_state_and_progress()
    {
        Up.Get(Radarr + "/api/v3/movie?tmdbId=438631", """[{"id":12,"title":"Dune","tmdbId":438631,"hasFile":false,"monitored":true,"isAvailable":true,"youTubeTrailerId":"n9xhJrPXop4"}]""");
        Up.Get(RadarrQueue, """{"records":[]}""");
        DuneInTmdb();
        var d = await Body(await Admin.GetAsync("/api/discover/detail?kind=movie&tmdbId=438631"));
        Assert.Equal("downloading", d.GetProperty("state").GetString());
        Assert.Equal("searching", d.GetProperty("progress").GetProperty("status").GetString());
        Assert.Equal("Looking for a release", d.GetProperty("progress").GetProperty("message").GetString());
        Assert.Single(d.GetProperty("trailers").EnumerateArray()); // TMDB's and Radarr's are the same video
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Radarr + "/api/v3/movie/lookup"));
    }

    [Fact]
    public async Task Detail_series_by_tmdb_id_resolves_tvdb_and_uses_aggregate_credits()
    {
        Up.Get(Sonarr + "/api/v3/series", "[]");
        Up.Get(Tmdb + "/tv/209867/external_ids?api_key=" + V3Key, """{"tvdb_id":424536}""");
        Up.Get(Sonarr + "/api/v3/series?tvdbId=424536", "[]");
        Up.Get(Sonarr + "/api/v3/series/lookup?term=tvdb%3A424536", """
            [{"title":"Frieren","tvdbId":424536,"year":2023,"network":"NTV","status":"continuing","seasons":[{"seasonNumber":1}],
              "genres":["Animation","Fantasy"],"originalLanguage":{"name":"Japanese"},"ratings":{"value":8.9}}]
            """);
        Up.Get(Tmdb + "/tv/209867?append_to_response=aggregate_credits,videos&api_key=" + V3Key, """
            {"id":209867,"name":"Frieren","backdrop_path":"/fb.jpg","number_of_seasons":1,
             "aggregate_credits":{"cast":[{"name":"Atsumi Tanezaki","roles":[{"character":"Frieren"}],"order":0}]},"videos":{"results":[]}}
            """);
        Up.Get(Yt + "/search?q=Frieren%202023%20official%20trailer&limit=5", """[{"id":"ZEkwCGJ3o7M","title":"Frieren | Official Trailer","durationSec":90}]""");
        var res = await Admin.GetAsync("/api/discover/detail?kind=series&tmdbId=209867");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var d = await Body(res);
        Assert.Equal("series", d.GetProperty("kind").GetString());
        Assert.Equal(209867, d.GetProperty("tmdbId").GetInt32());
        Assert.Equal(424536, d.GetProperty("tvdbId").GetInt32());
        Assert.True(d.GetProperty("anime").GetBoolean());
        Assert.Equal("NTV", d.GetProperty("network").GetString());
        Assert.Equal(1, d.GetProperty("seasonCount").GetInt32());
        Assert.Equal("Continuing", d.GetProperty("status").GetString());
        Assert.Equal("Frieren", d.GetProperty("cast")[0].GetProperty("character").GetString());
        Assert.Equal("ZEkwCGJ3o7M", Assert.Single(d.GetProperty("trailers").EnumerateArray()).GetProperty("youtubeId").GetString());
    }

    [Fact]
    public async Task Detail_validation_and_404()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/detail?kind=movie")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/detail?kind=movie&tvdbId=5")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/detail?kind=series")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/detail?kind=book&tmdbId=1")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/detail?kind=movie&tmdbId=-1")).StatusCode);
        Assert.Empty(Up.Calls);

        Up.Get(Radarr + "/api/v3/movie?tmdbId=99", "[]");
        Up.Status(HttpMethod.Get, Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=99", HttpStatusCode.NotFound);
        Assert.Equal(HttpStatusCode.NotFound, (await Admin.GetAsync("/api/discover/detail?kind=movie&tmdbId=99")).StatusCode);
        Up.Get(Sonarr + "/api/v3/series?tvdbId=98", "[]");
        Up.Get(Sonarr + "/api/v3/series/lookup?term=tvdb%3A98", "[]");
        Assert.Equal(HttpStatusCode.NotFound, (await Admin.GetAsync("/api/discover/detail?kind=series&tvdbId=98")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").GetAsync("/api/discover/detail?kind=movie&tmdbId=1")).StatusCode);
    }

    [Fact]
    public async Task Recaps_for_a_series_outside_the_library()
    {
        Up.Get(Sonarr + "/api/v3/series?tvdbId=424536", "[]");
        Up.Get(Sonarr + "/api/v3/series/lookup?term=tvdb%3A424536", """[{"title":"Frieren","tvdbId":424536}]""");
        Up.Get(Yt + "/search?q=Frieren%20season%202%20recap&limit=8", """
            [{"id":"aaaaaaaaaaa","title":"Short","channel":"c","durationSec":20},{"id":"bbbbbbbbbbb","title":"Recap","channel":"Crunchyroll","durationSec":300}]
            """);
        var res = await Admin.GetAsync("/api/discover/recaps?tvdbId=424536&season=2");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var recap = Assert.Single((await Body(res)).EnumerateArray());
        Assert.Equal("bbbbbbbbbbb", recap.GetProperty("youtubeId").GetString());
        Assert.Equal(300, recap.GetProperty("durationSec").GetInt32());
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/recaps")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.GetAsync("/api/discover/recaps?tvdbId=1&season=-1")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").GetAsync("/api/discover/recaps?tvdbId=1")).StatusCode);
    }

    [Fact]
    public async Task Cancel_movie_removes_downloads_then_the_movie()
    {
        Up.Get(Radarr + "/api/v3/movie?tmdbId=438631", """[{"id":12,"title":"Dune","tmdbId":438631,"hasFile":false}]""");
        Up.Get(RadarrQueue, """{"records":[{"id":900,"movieId":12,"status":"downloading"},{"id":901,"movieId":99,"status":"downloading"}]}""");
        Up.Status(HttpMethod.Delete, Radarr + "/api/v3/queue/900?removeFromClient=true&blocklist=false", HttpStatusCode.OK);
        Up.Status(HttpMethod.Delete, Radarr + "/api/v3/movie/12?deleteFiles=true&addImportExclusion=false", HttpStatusCode.OK);

        var res = await Admin.PostAsync("/api/request/cancel", Json("""{"kind":"movie","tmdbId":438631}"""));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Body(res);
        Assert.Equal("Dune", body.GetProperty("title").GetString());
        Assert.Equal("Cancelled Dune", body.GetProperty("message").GetString());
        Assert.Equal([Radarr + "/api/v3/queue/900?removeFromClient=true&blocklist=false", Radarr + "/api/v3/movie/12?deleteFiles=true&addImportExclusion=false"],
            Up.CallsTo(HttpMethod.Delete, Radarr).Select(c => c.Url));
        Assert.All(Up.CallsTo(HttpMethod.Delete, Radarr), c => Assert.Equal("radarr-key", c.ApiKey));
    }

    [Fact]
    public async Task Cancel_series_deletes_one_record_per_download()
    {
        Up.Get(Sonarr + "/api/v3/series?tvdbId=424536", """[{"id":5,"title":"Frieren","tvdbId":424536,"statistics":{"episodeFileCount":0}}]""");
        Up.Get(SonarrQueue, """{"records":[{"id":70,"seriesId":5,"downloadId":"X"},{"id":71,"seriesId":5,"downloadId":"X"},{"id":72,"seriesId":5,"downloadId":"Y"}]}""");
        Up.Status(HttpMethod.Delete, Sonarr + "/api/v3/queue/*", HttpStatusCode.NotFound); // already gone: ignored
        Up.Status(HttpMethod.Delete, Sonarr + "/api/v3/series/5?deleteFiles=true&addImportListExclusion=false", HttpStatusCode.OK);
        var res = await Admin.PostAsync("/api/request/cancel", Json("""{"kind":"series","tvdbId":424536}"""));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal([Sonarr + "/api/v3/queue/70?removeFromClient=true&blocklist=false", Sonarr + "/api/v3/queue/72?removeFromClient=true&blocklist=false",
            Sonarr + "/api/v3/series/5?deleteFiles=true&addImportListExclusion=false"], Up.CallsTo(HttpMethod.Delete, Sonarr).Select(c => c.Url));
    }

    [Fact]
    public async Task Cancel_with_files_is_409_and_unknown_is_404()
    {
        Up.Get(Radarr + "/api/v3/movie?tmdbId=438631", """[{"id":12,"title":"Dune","tmdbId":438631,"hasFile":true}]""");
        var res = await Admin.PostAsync("/api/request/cancel", Json("""{"kind":"movie","tmdbId":438631}"""));
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Equal("Dune already has files — delete it from the library instead", (await Body(res)).GetProperty("error").GetString());

        Up.Get(Radarr + "/api/v3/movie?tmdbId=7", "[]");
        Up.Get(Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=7", """{"title":"Seven","tmdbId":7}""");
        res = await Admin.PostAsync("/api/request/cancel", Json("""{"kind":"movie","tmdbId":7}"""));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal("Seven isn't in Radarr", (await Body(res)).GetProperty("error").GetString());

        Up.Get(Sonarr + "/api/v3/series?tvdbId=3", "[]");
        Up.Get(Sonarr + "/api/v3/series/lookup?term=tvdb%3A3", "[]");
        res = await Admin.PostAsync("/api/request/cancel", Json("""{"kind":"series","tvdbId":3}"""));
        Assert.Equal("This series isn't in Sonarr", (await Body(res)).GetProperty("error").GetString());
        Assert.Empty(Up.CallsTo(HttpMethod.Delete, Radarr));
        Assert.Empty(Up.CallsTo(HttpMethod.Delete, Sonarr));
    }

    [Fact]
    public async Task Cancel_needs_admin_and_a_valid_body()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").PostAsync("/api/request/cancel", Json("""{"kind":"movie","tmdbId":1}"""))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Admin.PostAsync("/api/request/cancel", Json("""{"kind":"movie"}"""))).StatusCode);
        Assert.Empty(Up.Calls);
    }

    [Fact]
    public async Task Trending_anime_is_popular_japanese_animation()
    {
        Up.Get(Tmdb + "/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc&page=1&api_key=" + V3Key, """
            {"results":[{"id":209867,"name":"Frieren","first_air_date":"2023-09-29","genre_ids":[16],"original_language":"ja"}]}
            """);
        Up.Get(Sonarr + "/api/v3/series", """[{"id":5,"tvdbId":424536,"tmdbId":209867,"statistics":{"episodeFileCount":0}}]""");
        Up.Get(SonarrQueue, """{"records":[]}""");
        var item = (await Body(await Admin.GetAsync("/api/discover/trending?kind=anime"))).GetProperty("items")[0];
        Assert.Equal("series", item.GetProperty("kind").GetString());
        Assert.True(item.GetProperty("anime").GetBoolean());
        Assert.Equal("downloading", item.GetProperty("state").GetString());
        Assert.Equal("searching", item.GetProperty("progress").GetProperty("status").GetString());
    }

    [Fact]
    public async Task Add_anime_series_sets_series_type()
    {
        Up.Get(Sonarr + "/api/v3/series/lookup?term=tvdb%3A424536", """
            [{"title":"Frieren","tvdbId":424536,"seriesType":"standard","genres":["Animation"],"originalLanguage":{"name":"Japanese"},"seasons":[{"seasonNumber":1}]}]
            """);
        Up.Get(Sonarr + "/api/v3/series?tvdbId=424536", "[]");
        Up.Get(Sonarr + "/api/v3/qualityprofile", """[{"id":3,"name":"HD"}]""");
        Up.Get(Sonarr + "/api/v3/rootfolder", """[{"path":"/tv"}]""");
        Up.Json(HttpMethod.Post, Sonarr + "/api/v3/series", """{"id":5,"title":"Frieren"}""", HttpStatusCode.Created);
        Assert.Equal(HttpStatusCode.OK, (await Admin.PostAsync("/api/request", Json("""{"kind":"series","tvdbId":424536}"""))).StatusCode);
        var sent = JsonNode.Parse(Up.CallsTo(HttpMethod.Post, Sonarr).Single().Body!)!;
        Assert.Equal("anime", sent["seriesType"]!.GetValue<string>());
        Assert.Equal("/tv", sent["rootFolderPath"]!.GetValue<string>());
    }
}

/// <summary>Radarr only, no TMDB key and no yt-resolver: no cast, Radarr's trailer only, recaps 501.</summary>
public class DiscoverDetailBareTests : IDisposable
{
    private const string Radarr = "http://radarr.test";
    private readonly TerminalApp _app = new(settings: new() { ["RADARR_URL"] = Radarr, ["RADARR_API_KEY"] = "radarr-key" });
    public void Dispose() => _app.Dispose();

    [Fact]
    public async Task Detail_without_tmdb_key()
    {
        _app.Upstream.Get(Radarr + "/api/v3/movie?tmdbId=438631", "[]");
        _app.Upstream.Get(Radarr + "/api/v3/movie/lookup/tmdb?tmdbId=438631", """
            {"title":"Dune","tmdbId":438631,"youTubeTrailerId":"n9xhJrPXop4","images":[{"coverType":"fanart","remoteUrl":"http://image.tmdb.org/t/p/original/f.jpg"}]}
            """);
        var admin = _app.As("tok-admin");
        var res = await admin.GetAsync("/api/discover/detail?kind=movie&tmdbId=438631");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var d = JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
        Assert.Empty(d.GetProperty("cast").EnumerateArray());
        Assert.Equal("https://image.tmdb.org/t/p/w1280/f.jpg", d.GetProperty("backdropUrl").GetString());
        Assert.Equal("n9xhJrPXop4", Assert.Single(d.GetProperty("trailers").EnumerateArray()).GetProperty("youtubeId").GetString());
        Assert.Empty(_app.Upstream.CallsTo(HttpMethod.Get, RequestService.TmdbBase));

        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/discover/detail?kind=series&tvdbId=1")).StatusCode);
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/discover/recaps?tvdbId=1")).StatusCode);
        Assert.Equal(HttpStatusCode.NotImplemented, (await admin.GetAsync("/api/discover/trending?kind=anime")).StatusCode);
    }
}

/// <summary>Nothing configured: the new endpoints are 403 for users and 501 for admins.</summary>
public class DiscoverDetailUnconfiguredTests : IDisposable
{
    private readonly TerminalApp _app = new();
    public void Dispose() => _app.Dispose();

    [Fact]
    public async Task Users_403_admins_501()
    {
        var body = new StringContent("""{"kind":"movie","tmdbId":1}""", Encoding.UTF8, "application/json");
        foreach (var (token, status) in new[] { ("tok-alice", HttpStatusCode.Forbidden), ("tok-admin", HttpStatusCode.NotImplemented) })
        {
            var c = _app.As(token);
            Assert.Equal(status, (await c.GetAsync("/api/discover/downloads")).StatusCode);
            Assert.Equal(status, (await c.GetAsync("/api/discover/detail?kind=movie&tmdbId=1")).StatusCode);
            Assert.Equal(status, (await c.GetAsync("/api/discover/recaps?tvdbId=1")).StatusCode);
            Assert.Equal(status, (await c.PostAsync("/api/request/cancel", body)).StatusCode);
        }
        Assert.Empty(_app.Upstream.Calls);
    }
}
