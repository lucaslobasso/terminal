using System.Text.Json;
using Terminal.Server;

namespace Terminal.Server.Tests;

public class YouTubeTests
{
    [Theory]
    [InlineData("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ")]
    [InlineData("http://youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=10", "dQw4w9WgXcQ")]
    [InlineData("https://m.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ")]
    [InlineData("https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ")]
    [InlineData("https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ")]
    [InlineData("https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1", "dQw4w9WgXcQ")]
    [InlineData("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ")]
    [InlineData("https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ")]
    [InlineData("www.youtube.com/watch?v=a-b_c1234XY", "a-b_c1234XY")]
    [InlineData("plugin://plugin.video.youtube/?action=play_video&videoid=dQw4w9WgXcQ", "dQw4w9WgXcQ")]
    public void Extracts_youtube_ids(string url, string id) => Assert.Equal(id, YouTube.ExtractId(url));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("https://vimeo.com/123456")]
    [InlineData("https://www.youtube.com/watch?v=short")]
    [InlineData("https://www.youtube.com/watch?v=dQw4w9WgXcQ<script>")]
    [InlineData("https://notyoutube.com/watch?v=dQw4w9WgXcQ")]
    [InlineData("https://www.youtube.com/channel/UCabcdefghijk")]
    [InlineData("not a url at all")]
    public void Rejects_non_youtube_or_bad_ids(string? url) => Assert.Null(YouTube.ExtractId(url));

    [Theory]
    [InlineData(404, 404)]
    [InlineData(422, 422)]
    [InlineData(502, 502)]
    [InlineData(500, 502)]
    [InlineData(401, 502)]
    public void Stream_errors_keep_404_and_422(int upstream, int expected) => Assert.Equal(expected, YouTube.StreamErrorStatus(upstream));

    [Theory]
    [InlineData("""{"error":"this video has no version with H.264 video and AAC audio"}""", "this video has no version with H.264 video and AAC audio")]
    [InlineData("""{"error":""}""", null)]
    [InlineData("""{"other":1}""", null)]
    [InlineData("""{"error":5}""", null)]
    [InlineData("not json", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void Resolver_error_text(string? body, string? expected) => Assert.Equal(expected, YouTube.ResolverErrorText(body));

    [Fact]
    public void Trailers_are_deduplicated_and_named()
    {
        var list = YouTube.Trailers([
            new JfTrailer { Url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ", Name = "Official Trailer" },
            new JfTrailer { Url = "https://youtu.be/dQw4w9WgXcQ", Name = "Same again" },
            new JfTrailer { Url = "https://vimeo.com/1", Name = "Vimeo" },
            new JfTrailer { Url = "https://youtu.be/AAAAAAAAAAA", Name = null },
        ]);
        Assert.Equal([new TrailerRef("Official Trailer", "dQw4w9WgXcQ"), new TrailerRef("Trailer", "AAAAAAAAAAA")], list);
        Assert.Empty(YouTube.Trailers(null));
    }

    [Fact]
    public void Recaps_keep_one_to_fifteen_minutes_top_three()
    {
        YtSearchResult R(string id, double? sec) => new() { Id = id, Title = "t" + id, Channel = "c", DurationSec = sec };
        var picked = YouTube.PickRecaps([
            R("AAAAAAAAAA1", 30), R("AAAAAAAAAA2", 60), R("AAAAAAAAAA3", 2000), R("bad", 300),
            R("AAAAAAAAAA4", 899.6), R("AAAAAAAAAA5", null), R("AAAAAAAAAA6", 900), R("AAAAAAAAAA7", 120),
        ]);
        Assert.Equal(["AAAAAAAAAA2", "AAAAAAAAAA4", "AAAAAAAAAA6"], picked.Select(p => p.YoutubeId));
        Assert.Equal(900, picked[1].DurationSec);
        Assert.Equal("Show season 2 recap", YouTube.RecapQuery("Show", 2));
        Assert.Equal("Show recap", YouTube.RecapQuery("Show", null));
    }
}

public class ArrMatchTests
{
    [Fact]
    public void Movie_matches_tmdb_then_imdb()
    {
        RadarrMovie[] movies = [new() { Id = 1, TmdbId = 100, ImdbId = "tt1" }, new() { Id = 2, TmdbId = 200, ImdbId = "tt2" }];
        Assert.Equal(2, ArrMatch.FindMovie(movies, 200, null)?.Id);
        Assert.Equal(1, ArrMatch.FindMovie(movies, 999, "TT1")?.Id);
        Assert.Null(ArrMatch.FindMovie(movies, 999, "tt9"));
        Assert.Null(ArrMatch.FindMovie(movies, null, null));
    }

    [Fact]
    public void Series_matches_tvdb_then_imdb()
    {
        SonarrSeries[] series = [new() { Id = 7, TvdbId = 70, ImdbId = "tt7" }, new() { Id = 8, TvdbId = 80 }];
        Assert.Equal(8, ArrMatch.FindSeries(series, 80, null)?.Id);
        Assert.Equal(7, ArrMatch.FindSeries(series, null, "tt7")?.Id);
        Assert.Null(ArrMatch.FindSeries(series, 1, ""));
        Assert.Null(ArrMatch.ParseInt("0"));
        Assert.Equal(42, ArrMatch.ParseInt("42"));
    }

    [Fact]
    public void Path_tail_compares_across_container_roots()
    {
        Assert.Equal("heavenly delusion", ArrMatch.Tail("/media/tv/Heavenly Delusion/", 1));
        Assert.Equal(ArrMatch.Tail(@"D:\Media\Movies\Heat (1995)\Heat.mkv", 2), ArrMatch.Tail("/data/Movies/Heat (1995)/Heat.mkv", 2));
        Assert.Null(ArrMatch.Tail("/Heat.mkv", 2));
        Assert.Null(ArrMatch.Tail(null, 1));
        Assert.Null(ArrMatch.Tail("  ", 1));
    }

    [Fact]
    public void Series_falls_back_to_tmdb_then_folder()
    {
        SonarrSeries[] series = [new() { Id = 1, TvdbId = 10, TmdbId = 100, Path = "/data/TV/Alpha" }, new() { Id = 2, TvdbId = 20, Path = "/data/TV/PLUR1BUS" }];
        Assert.Equal(1, ArrMatch.FindSeries(series, 99, null, 100)?.Id);
        Assert.Equal(2, ArrMatch.FindSeries(series, 99, null, 99, "/media/tv/plur1bus")?.Id);
        // Ids win over the folder.
        Assert.Equal(1, ArrMatch.FindSeries(series, 10, null, null, "/media/tv/PLUR1BUS")?.Id);
        Assert.Null(ArrMatch.FindSeries(series, 99, null, 99, "/media/tv/Pluribus"));
    }

    [Fact]
    public void Movie_falls_back_to_the_same_folder_and_file()
    {
        RadarrMovie[] movies =
        [
            new() { Id = 1, TmdbId = 1, MovieFile = new() { Path = "/data/Movies/Heat (1995)/Heat.mkv" } },
            new() { Id = 2, TmdbId = 2 },
        ];
        Assert.Equal(1, ArrMatch.FindMovie(movies, 5, null, "/media/movies/Heat (1995)/Heat.mkv")?.Id);
        // The folder alone is not enough for a movie (a file in the library root has the root as its folder).
        Assert.Null(ArrMatch.FindMovie(movies, 5, null, "/media/movies/Heat (1995)/Other.mkv"));
        Assert.Null(ArrMatch.FindMovie(movies, 5, null, null));
    }

    private static readonly List<SonarrEpisode> Show =
    [
        new() { Id = 11, SeasonNumber = 1, EpisodeNumber = 1, EpisodeFileId = 101, HasFile = true },
        new() { Id = 12, SeasonNumber = 1, EpisodeNumber = 2, EpisodeFileId = 102, HasFile = true },
        new() { Id = 13, SeasonNumber = 1, EpisodeNumber = 3, EpisodeFileId = 102, HasFile = true }, // E02-E03 in one file
        new() { Id = 21, SeasonNumber = 2, EpisodeNumber = 1, EpisodeFileId = 0 },
        new() { Id = 1, SeasonNumber = 0, EpisodeNumber = 1, EpisodeFileId = 900, HasFile = true },
    ];

    [Fact]
    public void Jellyfin_numbers_map_to_sonarr_episodes()
    {
        Assert.Equal([11], ArrMatch.EpisodesFor(Show, new JfItem { ParentIndexNumber = 1, IndexNumber = 1 }).Select(e => e.Id));
        Assert.Equal([12, 13], ArrMatch.EpisodesFor(Show, new JfItem { ParentIndexNumber = 1, IndexNumber = 2, IndexNumberEnd = 3 }).Select(e => e.Id));
        Assert.Equal([1], ArrMatch.EpisodesFor(Show, new JfItem { ParentIndexNumber = 0, IndexNumber = 1 }).Select(e => e.Id));
        Assert.Empty(ArrMatch.EpisodesFor(Show, new JfItem { IndexNumber = 1 }));
        Assert.Empty(ArrMatch.EpisodesFor(Show, new JfItem { ParentIndexNumber = 5, IndexNumber = 1 }));
    }

    [Fact]
    public void Plan_deletes_shared_files_only_when_allowed()
    {
        var e12 = Show.Where(e => e.Id == 12).ToList();
        // Explicit delete of E02: the shared file goes and both episodes in it are unmonitored.
        var (files, unmonitor) = ArrMatch.Plan(Show, e12, onlyWhollyChosen: false);
        Assert.Equal([102], files);
        Assert.Equal([12, 13], unmonitor);
        // Watched sweep with only E02 watched: the file also holds E03, so nothing is touched.
        (files, unmonitor) = ArrMatch.Plan(Show, e12, onlyWhollyChosen: true);
        Assert.Empty(files);
        Assert.Empty(unmonitor);
        // Whole season 1 + an episode without a file.
        var chosen = Show.Where(e => e.SeasonNumber is 1 or 2).ToList();
        (files, unmonitor) = ArrMatch.Plan(Show, chosen, onlyWhollyChosen: true);
        Assert.Equal([101, 102], files);
        Assert.Equal([11, 12, 13, 21], unmonitor);
    }
}

public class RemovalPlannerTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 20, 12, 0, 0, TimeSpan.Zero);

    private static JfItem Ep(string id, double daysAgo, string season = "s1", string series = "show", bool played = true) => new()
    {
        Id = id, Type = "Episode", SeasonId = season, SeriesId = series, ParentId = season,
        UserData = new JfUserData { Played = played, LastPlayedDate = Now.AddDays(-daysAgo) },
    };

    private static JfItem Movie(string id, double daysAgo) => new()
    {
        Id = id, Type = "Movie", UserData = new JfUserData { Played = true, LastPlayedDate = Now.AddDays(-daysAgo) },
    };

    private static List<RemovalCandidate> Plan(IEnumerable<JfItem> items, string[]? kept = null, string[]? inProgress = null,
        int days = 7, bool movies = true, bool episodes = true) =>
        RemovalPlanner.Plan(items, (kept ?? []).ToHashSet(), (inProgress ?? []).ToHashSet(), days, movies, episodes);

    [Fact]
    public void Due_only_after_the_configured_days()
    {
        var plan = Plan([Ep("old", 8), Ep("fresh", 2), Movie("m", 7.01)]);
        Assert.Equal(["old", "m", "fresh"], plan.Select(c => c.Item.Id)); // soonest removal first
        Assert.Equal(["old", "m"], plan.Where(c => c.DueAt(Now)).Select(c => c.Item.Id));
        var fresh = plan.Single(c => c.Item.Id == "fresh");
        Assert.Equal(Now.AddDays(5), fresh.RemoveAt);
        Assert.Equal("episode", fresh.Kind);
        Assert.Equal("movie", plan.Single(c => c.Item.Id == "m").Kind);
        Assert.DoesNotContain(Plan([Ep("old", 8)], days: 30), c => c.DueAt(Now));
    }

    [Fact]
    public void Keep_on_item_season_or_series_is_inherited()
    {
        var items = new[] { Ep("e1", 10, "s1", "showA"), Ep("e2", 10, "s2", "showA"), Ep("e3", 10, "s9", "showB"), Ep("e4", 10, "s8", "showC"), Movie("m", 10) };
        var plan = Plan(items, kept: ["s1", "showB", "m"]);
        Assert.Equal(5, plan.Count); // kept items stay in the preview, flagged
        Assert.Equal(["e1", "e3", "m"], plan.Where(c => c.Kept).Select(c => c.Item.Id).Order());
        Assert.Equal(["e2", "e4"], plan.Where(c => c.DueAt(Now)).Select(c => c.Item.Id).Order());
    }

    [Fact]
    public void In_progress_by_anyone_and_unplayed_are_skipped()
    {
        var plan = Plan([Ep("e1", 10), Ep("e2", 10), Ep("e3", 10, played: false), new JfItem { Id = "x", Type = "Episode" }], inProgress: ["e2"]);
        Assert.Equal(["e1"], plan.Select(c => c.Item.Id));
    }

    [Fact]
    public void Only_types_with_an_arr_are_considered()
    {
        JfItem[] items = [Ep("e", 10), Movie("m", 10), new JfItem { Id = "s", Type = "Series", UserData = new JfUserData { Played = true, LastPlayedDate = Now } }];
        Assert.Equal(["e"], Plan(items, movies: false).Select(c => c.Item.Id));
        Assert.Equal(["m"], Plan(items, episodes: false).Select(c => c.Item.Id));
    }
}

public class SettingsUpdateTests
{
    private static string? Apply(string json, out TerminalSettings result, TerminalSettings? current = null)
    {
        using var doc = JsonDocument.Parse(json);
        return SettingsUpdate.TryApply(current ?? TerminalSettings.Default, doc.RootElement.Clone(), out result);
    }

    [Fact]
    public void Defaults_are_off_seven_days_no_owner_1080()
    {
        Assert.Equal(new TerminalSettings(false, 7, null, "1080"), TerminalSettings.Default);
    }

    [Fact]
    public void Partial_update_keeps_other_fields_and_null_clears_owner()
    {
        Assert.Null(Apply("""{"autoRemoveDays":14}""", out var s));
        Assert.Equal(TerminalSettings.Default with { AutoRemoveDays = 14 }, s);

        Assert.Null(Apply("""{"autoRemoveEnabled":true,"ownerUserId":"abc-123","trailerQuality":"low"}""", out s, s));
        Assert.Equal(new TerminalSettings(true, 14, "abc-123", "low"), s);

        Assert.Null(Apply("""{"ownerUserId":null}""", out s, s));
        Assert.Null(s.OwnerUserId);
        Assert.True(s.AutoRemoveEnabled);

        Assert.Null(Apply("{}", out var same, s));
        Assert.Equal(s, same);
    }

    [Theory]
    [InlineData("""{"autoRemoveDays":0}""")]
    [InlineData("""{"autoRemoveDays":366}""")]
    [InlineData("""{"autoRemoveDays":7.5}""")]
    [InlineData("""{"autoRemoveDays":"7"}""")]
    [InlineData("""{"autoRemoveEnabled":"yes"}""")]
    [InlineData("""{"ownerUserId":"bad id"}""")]
    [InlineData("""{"ownerUserId":5}""")]
    [InlineData("""{"trailerQuality":"1440"}""")]
    [InlineData("""{"surprise":1}""")]
    [InlineData("""[1]""")]
    public void Invalid_values_are_rejected(string json)
    {
        Assert.NotNull(Apply(json, out var s));
        Assert.Equal(TerminalSettings.Default, s);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(365)]
    public void Day_bounds_are_inclusive(int days) => Assert.Null(Apply($$"""{"autoRemoveDays":{{days}}}""", out _));
}

public class RequestLogTests
{
    [Fact]
    public void Only_refused_changes_under_api_are_logged()
    {
        Assert.True(RequestLog.Logged("POST", "/api/delete/abc"));
        Assert.True(RequestLog.Logged("DELETE", "/api/keep/abc"));
        Assert.False(RequestLog.Logged("GET", "/api/capabilities"));
        Assert.False(RequestLog.Logged("OPTIONS", "/api/delete/abc"));
        Assert.False(RequestLog.Logged("POST", "/api/log"));
        Assert.False(RequestLog.Logged("POST", "/tv/manifest.json"));
    }

    [Fact]
    public void Line_names_the_status_device_key_and_origin_but_no_values()
    {
        Assert.Equal("POST /api/delete/abc -> 401 (device key: no, origin: null)", RequestLog.Line("POST", "/api/delete/abc", 401, false, "null"));
        Assert.Equal("PUT /api/keep/x -> 403 (device key: yes, origin: none)", RequestLog.Line("PUT", "/api/keep/x", 403, true, null));
    }
}
