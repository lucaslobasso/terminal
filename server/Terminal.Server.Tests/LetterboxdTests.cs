using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Terminal.Server;

namespace Terminal.Server.Tests;

internal static class LbFixtures
{
    public const string Rss = """
        <?xml version="1.0" encoding="utf-8"?>
        <rss version="2.0" xmlns:letterboxd="https://letterboxd.com" xmlns:tmdb="https://themoviedb.org" xmlns:dc="http://purl.org/dc/elements/1.1/">
          <channel>
            <title>Letterboxd - someone</title>
            <link>https://letterboxd.com/someone/</link>
            <item>
              <title>Dune: Part Two, 2024 - ★★★★½</title>
              <link>https://letterboxd.com/someone/film/dune-part-two/</link>
              <guid isPermaLink="false">letterboxd-review-1</guid>
              <pubDate>Sat, 6 Dec 2025 20:00:00 +1300</pubDate>
              <letterboxd:watchedDate>2025-12-06</letterboxd:watchedDate>
              <letterboxd:rewatch>Yes</letterboxd:rewatch>
              <letterboxd:filmTitle>Dune: Part Two</letterboxd:filmTitle>
              <letterboxd:filmYear>2024</letterboxd:filmYear>
              <letterboxd:memberRating>4.5</letterboxd:memberRating>
              <letterboxd:memberLike>Yes</letterboxd:memberLike>
              <tmdb:movieId>693134</tmdb:movieId>
              <description><![CDATA[ <p><img src="https://a.ltrbxd.com/resized/film-poster/dune2.jpg?v=1"/></p> <p>Sand &amp; worms.<br/>Still great.</p><p>Second &quot;para&quot;.</p> ]]></description>
              <dc:creator>Someone</dc:creator>
            </item>
            <item>
              <title>Heat, 1995</title>
              <link>https://letterboxd.com/someone/film/heat-1995/</link>
              <guid isPermaLink="false">letterboxd-watch-2</guid>
              <letterboxd:watchedDate>2025-11-01</letterboxd:watchedDate>
              <letterboxd:rewatch>No</letterboxd:rewatch>
              <letterboxd:filmTitle>Heat</letterboxd:filmTitle>
              <letterboxd:filmYear>1995</letterboxd:filmYear>
              <tmdb:movieId>949</tmdb:movieId>
              <description><![CDATA[ <p><img src="https://a.ltrbxd.com/resized/film-poster/heat.jpg"/></p> <p>Watched on Saturday November 1, 2025.</p> ]]></description>
            </item>
            <item>
              <title>My favourite films</title>
              <link>https://letterboxd.com/someone/list/favs/</link>
              <guid isPermaLink="false">letterboxd-list-3</guid>
              <description><![CDATA[ <p>A list</p> ]]></description>
            </item>
            <item>
              <title>Some Show</title>
              <letterboxd:filmTitle>Some Show</letterboxd:filmTitle>
              <letterboxd:watchedDate>2025-10-01</letterboxd:watchedDate>
              <tmdb:tvId>1234</tmdb:tvId>
              <description><![CDATA[ <p>tv</p> ]]></description>
            </item>
          </channel>
        </rss>
        """;

    public static byte[] Zip(params (string Name, string Text)[] files)
    {
        var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
            foreach (var (name, text) in files)
            {
                using var w = new StreamWriter(zip.CreateEntry(name).Open(), new UTF8Encoding(true));
                w.Write(text);
            }
        return ms.ToArray();
    }

    public static byte[] Export() => Zip(
        ("diary.csv", "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\r\n" +
                      "2020-01-02,Heat,1995,https://boxd.it/d1,4,,,2020-01-01\r\n" +
                      "2023-05-02,Heat,1995,https://boxd.it/d2,5,Yes,,2023-05-01\r\n" +
                      "2021-03-03,Amélie,2001,https://boxd.it/d3,,,,2021-03-03\r\n"),
        ("watched.csv", "Date,Name,Year,Letterboxd URI\n2019-01-01,Heat,1995,https://boxd.it/heat\n2019-02-02,Obscure Film,1971,https://boxd.it/obs\n2018-01-01,Arrival,2016,https://boxd.it/arr\n"),
        ("ratings.csv", "Date,Name,Year,Letterboxd URI,Rating\n2023-05-02,Heat,1995,https://boxd.it/heat,4.5\n"),
        ("reviews.csv", "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date\n" +
                        "2023-05-02,Heat,1995,https://boxd.it/d2,5,Yes,\"Best, \"\"heist\"\" film.\nTwo lines.\",,2023-05-01\n"),
        ("likes/films.csv", "Date,Name,Year,Letterboxd URI\n2023-05-02,Heat,1995,https://boxd.it/heat\n"),
        ("deleted/diary.csv", "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2024-01-01,Ghost,2000,https://boxd.it/g,,,,2024-01-01\n"));
}

public class LetterboxdLogicTests
{
    [Theory]
    [InlineData("to-download", true)]
    [InlineData("download_queue", true)]
    [InlineData("Bad List", false)]
    [InlineData("", false)]
    [InlineData("../x", false)]
    public void List_slugs_allow_dashes_and_underscores(string slug, bool ok) => Assert.Equal(ok, LetterboxdValues.ValidList(slug));

    [Fact]
    public void Rss_parses_films_and_skips_lists_and_tv()
    {
        var list = LetterboxdRss.Parse(new MemoryStream(Encoding.UTF8.GetBytes(LbFixtures.Rss)));
        Assert.Equal([693134, 949], list.Select(e => e.TmdbId));
        var dune = list[0];
        Assert.Equal("Dune: Part Two", dune.Title);
        Assert.Equal(2024, dune.Year);
        Assert.Equal("2025-12-06", dune.WatchedDate);
        Assert.Equal(4.5, dune.Rating);
        Assert.True(dune.Rewatch);
        Assert.True(dune.Liked);
        Assert.Equal("Sand & worms.\nStill great.\n\nSecond \"para\".", dune.Review);
        Assert.Equal("https://letterboxd.com/someone/film/dune-part-two/", dune.LetterboxdUri);
        Assert.Equal("https://a.ltrbxd.com/resized/film-poster/dune2.jpg?v=1", dune.PosterUrl);
        Assert.Equal("rss", dune.Source);
        var heat = list[1];
        Assert.Null(heat.Review); // "Watched on ..." placeholder only
        Assert.Null(heat.Rating);
        Assert.False(heat.Rewatch);
        Assert.False(heat.Liked);
    }

    [Theory]
    [InlineData("<p>This review may contain spoilers.</p><p>Twist!</p>", "Twist!")]
    [InlineData("<p>This review may contain spoilers.</p>", null)]
    [InlineData("<p>Watched on Monday January 5, 2026.</p>", null)]
    [InlineData("<p>a&nbsp;b &lt;3</p>", "a b <3")]
    [InlineData("", null)]
    public void Review_text(string html, string? expected) => Assert.Equal(expected, LetterboxdRss.Review(html));

    [Fact]
    public void Csv_handles_quotes_commas_multiline_bom_and_crlf()
    {
        var rows = Csv.Parse("﻿a,b,c\r\n\"x, y\",\"say \"\"hi\"\"\",\"line1\r\nline2\"\r\n,,\n\"\"\n");
        Assert.Equal(4, rows.Count);
        Assert.Equal(["a", "b", "c"], rows[0]);
        Assert.Equal(["x, y", "say \"hi\"", "line1\nline2"], rows[1]);
        Assert.Equal(["", "", ""], rows[2]);
        Assert.Equal([""], rows[3]);
        Assert.Single(Csv.Parse("only"));
        Assert.Empty(Csv.Parse(""));
    }

    [Fact]
    public void Csv_records_tolerate_missing_columns_and_field_quotes()
    {
        var recs = Csv.Records("Name,Year\nHeat\nDune,2021,extra\n");
        Assert.Equal("", recs[0]["Year"]);
        Assert.Equal("2021", recs[1]["year"]);
        Assert.Equal("plain", Csv.Field("plain"));
        Assert.Equal("\"a,b\"", Csv.Field("a,b"));
        Assert.Equal("\"say \"\"x\"\"\"", Csv.Field("say \"x\""));
        Assert.Equal("\"l1\nl2\"", Csv.Field("l1\nl2"));
    }

    [Fact]
    public void Export_merges_files_per_film()
    {
        var films = LetterboxdExport.Read(new MemoryStream(LbFixtures.Export()));
        Assert.Equal(["Heat", "Obscure Film", "Arrival", "Amélie"], films.Select(f => f.Name)); // deleted/ ignored
        var heat = films[0];
        Assert.Equal("2023-05-01", heat.WatchedDate); // newest diary row
        Assert.Equal(4.5, heat.Rating); // ratings.csv is the current rating
        Assert.Equal("Best, \"heist\" film.\nTwo lines.", heat.Review);
        Assert.True(heat.Rewatch);
        Assert.True(heat.Liked);
        Assert.Equal("https://boxd.it/heat", heat.LetterboxdUri); // film URI over diary URI
        Assert.Equal("2019-02-02", films[1].WatchedDate); // watched.csv only: its Date
        Assert.Equal("https://boxd.it/d3", films[3].LetterboxdUri);
        Assert.False(films[3].Liked);
    }

    [Fact]
    public void Export_rejects_a_zip_without_csvs_and_non_zips()
    {
        Assert.Throws<InvalidDataException>(() => LetterboxdExport.Read(new MemoryStream(LbFixtures.Zip(("readme.txt", "x")))));
        Assert.ThrowsAny<InvalidDataException>(() => LetterboxdExport.Read(new MemoryStream(Encoding.UTF8.GetBytes("not a zip"))));
    }

    [Theory]
    [InlineData("diary.csv", "diary.csv")]
    [InlineData("letterboxd-x-2026/diary.csv", "diary.csv")]
    [InlineData("deleted/diary.csv", null)]
    [InlineData("a/b/diary.csv", null)]
    [InlineData("likes/films.csv", "likes/films.csv")]
    [InlineData("root/likes/films.csv", "likes/films.csv")]
    [InlineData("lists/films.csv", null)]
    public void Known_entries(string name, string? expected) => Assert.Equal(expected, LetterboxdExport.Known(name));

    [Theory]
    [InlineData("Amélie", "amelie")]
    [InlineData("  Schindler's List ", "schindlers list")]
    [InlineData("Fast & Furious", "fast and furious")]
    [InlineData("Dune: Part Two", "dune part two")]
    [InlineData("WALL·E", "walle")]
    public void Normalize(string input, string expected) => Assert.Equal(expected, LetterboxdMatch.Normalize(input));

    private static JfItem Movie(string id, string name, int? year, string? tmdb, bool played = false, string? original = null, DateTimeOffset? created = null) => new()
    {
        Id = id, Name = name, Type = "Movie", ProductionYear = year, OriginalTitle = original, DateCreated = created,
        ProviderIds = tmdb is null ? null : new() { ["Tmdb"] = tmdb },
        UserData = new JfUserData { Played = played },
    };

    [Fact]
    public void Library_match_by_title_or_original_title_and_year_within_one()
    {
        var movies = new[]
        {
            Movie("a", "Amelie", 2001, "194"),
            Movie("b", "Le fabuleux destin", 2001, "999", original: "Amélie"),
            Movie("c", "Heat", 1986, "1"),
            Movie("d", "Heat", 1996, "949"),
            Movie("e", "No Id", 2000, null),
        };
        Assert.Equal("a", LetterboxdMatch.InLibrary("Amélie", 2001, movies)?.Id);
        Assert.Equal("d", LetterboxdMatch.InLibrary("Heat", 1995, movies)?.Id);
        Assert.Null(LetterboxdMatch.InLibrary("Heat", 1990, movies));
        Assert.Null(LetterboxdMatch.InLibrary("No Id", 2000, movies));
        Assert.Equal("b", LetterboxdMatch.InLibrary("Le Fabuleux Destin", 2002, movies)?.Id);
    }

    [Fact]
    public void Tmdb_pick_prefers_exact_title_then_exact_year()
    {
        TmdbMovieHit H(int id, string title, string date, string? original = null) => new() { Id = id, Title = title, ReleaseDate = date, OriginalTitle = original };
        var results = new[] { H(1, "Heat Wave", "1995-01-01"), H(2, "Heat", "1996-02-01"), H(3, "Heat", "1995-12-15") };
        Assert.Equal(3, LetterboxdMatch.PickTmdb("Heat", 1995, results)?.Id);
        Assert.Equal(1, LetterboxdMatch.PickTmdb("Hot", 1995, results)?.Id); // no title match: first of that year
        Assert.Null(LetterboxdMatch.PickTmdb("Hot", null, results));
        Assert.Equal(9, LetterboxdMatch.PickTmdb("Amélie", 2001, [H(9, "Amelie", "2001-04-25", "Le Fabuleux Destin d'Amélie Poulain")])?.Id);
        Assert.Null(LetterboxdMatch.PickTmdb("Heat", 2010, results));
    }

    private static LetterboxdEntry E(int id, string? date, double? rating = null, string? review = null, string source = "rss") =>
        new(id, "T" + id, 2000, date, rating, review, false, false, "https://letterboxd.com/x/film/t/", source);

    [Fact]
    public void Merge_newest_date_wins_and_keeps_non_empty_rating_and_review()
    {
        var stored = E(1, "2025-01-01", 4, "old review") with { Liked = true, JellyfinId = "j1", MarkedAt = "2025-01-02T00:00:00Z" };
        var newer = E(1, "2025-06-01", null, null, "export") with { Rewatch = true };
        var m = LetterboxdMatch.Merge(stored, newer);
        Assert.Equal("2025-06-01", m.WatchedDate);
        Assert.Equal(4, m.Rating);
        Assert.Equal("old review", m.Review);
        Assert.True(m.Rewatch);
        Assert.True(m.Liked);
        Assert.Equal("export", m.Source);
        Assert.Equal("j1", m.JellyfinId);

        var older = LetterboxdMatch.Merge(stored, E(1, "2024-01-01", 2, "older", "export"));
        Assert.Equal("2025-01-01", older.WatchedDate);
        Assert.Equal(4, older.Rating);
        Assert.Equal("old review", older.Review);
        Assert.Equal("rss", older.Source);

        var sameDay = LetterboxdMatch.Merge(stored, E(1, "2025-01-01", 5));
        Assert.Equal(5, sameDay.Rating); // a rating edit on the same entry comes through
        Assert.Equal(E(2, null), LetterboxdMatch.Merge(null, E(2, null)));
    }

    [Fact]
    public void Planner_marks_only_unplayed_library_movies_and_dismisses_the_rest()
    {
        var entries = new[]
        {
            E(10, "2025-01-01"), // in library, unplayed -> mark
            E(11, "2025-01-01"), // already played -> link only
            E(12, "2025-01-01"), // not in library
            E(13, "2025-01-01") with { JellyfinId = "m13", MarkedAt = "2025-01-02T00:00:00Z" }, // owner un-marked it -> leave
            E(14, "2020-01-01"), // added to the library long after the watch
            E(15, null),
        };
        var movies = new[]
        {
            Movie("m10", "A", 2000, "10"), Movie("m11", "B", 2000, "11", played: true), Movie("m13", "C", 2000, "13"),
            Movie("m14", "D", 2000, "14", created: new DateTimeOffset(2025, 6, 1, 0, 0, 0, TimeSpan.Zero)),
            Movie("m15", "E", 2000, "15"), new JfItem { Id = "ep", Type = "Episode", ProviderIds = new() { ["Tmdb"] = "10" } },
        };
        var dismissed = new HashSet<(string, int)> { ("movie", 12) };

        var rss = LetterboxdPlanner.Plan(entries, movies, dismissed, requireInLibraryWhenWatched: true);
        Assert.Equal(["m10", "m15"], rss.Marks.Select(m => m.Item.Id));
        Assert.Equal([(11, "m11")], rss.AlreadyPlayed);
        Assert.Equal(1, rss.NotInLibrary);
        Assert.Equal(1, rss.SkippedAddedLater);
        Assert.Equal([10, 11, 13, 14, 15], rss.Dismiss.Select(e => e.TmdbId));

        var import = LetterboxdPlanner.Plan(entries, movies, dismissed, requireInLibraryWhenWatched: false);
        Assert.Equal(["m10", "m14", "m15"], import.Marks.Select(m => m.Item.Id));
        Assert.Equal(new DateTimeOffset(2020, 1, 1, 12, 0, 0, TimeSpan.Zero), LetterboxdPlanner.PlayedAt("2020-01-01"));
        Assert.Null(LetterboxdPlanner.PlayedAt(null));
    }

    [Fact]
    public void Settings_update_validation()
    {
        var cur = new LetterboxdSettings("", false);
        JsonElement J(string s) => JsonDocument.Parse(s).RootElement;
        Assert.Null(LetterboxdEndpoints.TryApply(cur, J("""{"letterboxdUser":" some_user ","letterboxdEnabled":true}"""), out var s));
        Assert.Equal(new LetterboxdSettings("some_user", true), s);
        Assert.NotNull(LetterboxdEndpoints.TryApply(cur, J("""{"letterboxdUser":"bad/user"}"""), out _));
        Assert.NotNull(LetterboxdEndpoints.TryApply(cur, J("""{"letterboxdEnabled":"yes"}"""), out _));
        Assert.NotNull(LetterboxdEndpoints.TryApply(cur, J("""{"other":1}"""), out _));
        Assert.Null(LetterboxdEndpoints.TryApply(s, J("""{"letterboxdUser":""}"""), out var cleared));
        Assert.Equal("", cleared.LetterboxdUser);
    }
}

public class LetterboxdStoreTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("terminal-lb-").FullName;
    private readonly Store _store;
    public LetterboxdStoreTests() => _store = new Store(_dir);

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(_dir, true); } catch { }
    }

    [Fact]
    public void Upsert_counts_and_merges_and_settings_persist()
    {
        var e = new LetterboxdEntry(5, "Heat", 1995, "2025-01-01", 4, "rev", false, true, "https://boxd.it/x", "export");
        Assert.Equal((1, 0), _store.UpsertLetterboxdEntries([e]));
        Assert.Equal((0, 0), _store.UpsertLetterboxdEntries([e])); // unchanged
        Assert.Equal((0, 1), _store.UpsertLetterboxdEntries([e with { WatchedDate = "2025-02-01", Rating = null, Review = null, Source = "rss" }]));
        var got = _store.GetLetterboxdEntry(5)!;
        Assert.Equal("2025-02-01", got.WatchedDate);
        Assert.Equal(4, got.Rating);
        Assert.Equal("rev", got.Review);
        _store.SetLetterboxdJellyfin(5, "jf5", DateTimeOffset.UnixEpoch);
        Assert.Equal("1970-01-01T00:00:00Z", _store.GetLetterboxdEntry(5)!.MarkedAt);
        Assert.Equal((1, 1, 0, 1), _store.LetterboxdCounts());
        Assert.Null(_store.GetLetterboxdEntry(6));

        Assert.Equal(new LetterboxdSettings("", false), _store.GetLetterboxdSettings());
        _store.SetLetterboxdSettings(new LetterboxdSettings("someone", true));
        Assert.Equal(new LetterboxdSettings("someone", true), _store.GetLetterboxdSettings());
        Assert.Equal(TerminalSettings.Default, _store.GetSettings()); // the shared settings are untouched

        _store.ReplaceLetterboxdUnmatched([new LetterboxdUnmatched("X", 2000, null, null, null, "not found on TMDB")]);
        Assert.Single(_store.GetLetterboxdUnmatched());
        _store.ClearLetterboxdUnmatched();
        Assert.Empty(_store.GetLetterboxdUnmatched());
    }
}

public class LetterboxdApiTests : IDisposable
{
    private const string Jf = "http://jf.test:8096";
    private const string Radarr = "http://radarr.test";
    private const string V3Key = "0123456789abcdef0123456789abcdef";
    private const string MoviesUrl = Jf + "/Items?userId=owner1&recursive=true&includeItemTypes=Movie&fields=ProviderIds,OriginalTitle,DateCreated,ParentId,Path&enableUserData=true&enableImages=false";

    private readonly TerminalApp _app = new(settings: new()
    {
        ["JELLYFIN_API_KEY"] = "jf-key",
        ["RADARR_URL"] = Radarr, ["RADARR_API_KEY"] = "radarr-key",
        ["TMDB_API_KEY"] = V3Key,
    });

    public LetterboxdApiTests() => _app.Services.GetRequiredService<LetterboxdSync>().TmdbDelay = TimeSpan.Zero;
    public void Dispose() => _app.Dispose();

    private FakeHttp Up => _app.Upstream;
    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;

    private async Task Setup(string? user = "someone")
    {
        var admin = _app.As("tok-admin");
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsync("/api/settings", Json("""{"ownerUserId":"owner1","autoRemoveDays":7}"""))).StatusCode);
        if (user is not null)
            Assert.Equal(HttpStatusCode.OK, (await admin.PutAsync("/api/letterboxd/settings", Json($$"""{"letterboxdUser":"{{user}}","letterboxdEnabled":true}"""))).StatusCode);
        // Auto-remove planning: nothing else is played, nobody is mid-way.
        Up.Get(Jf + "/Items?userId=owner1&recursive=true&includeItemTypes=Movie,Episode&isPlayed=true&fields=ProviderIds,ParentId,Path&enableUserData=true&enableImages=false", """{"Items":[]}""");
        Up.Get(Jf + "/Users", """[{"Id":"owner1","Name":"Owner"}]""");
        Up.Get(Jf + "/UserItems/Resume?userId=owner1&includeItemTypes=Movie,Episode&limit=1000&enableImages=false", """{"Items":[]}""");
    }

    [Theory]
    [InlineData("GET", "/api/letterboxd/status")]
    [InlineData("PUT", "/api/letterboxd/settings")]
    [InlineData("POST", "/api/letterboxd/sync")]
    [InlineData("POST", "/api/letterboxd/import")]
    [InlineData("DELETE", "/api/letterboxd/unmatched")]
    public async Task Admin_routes_refuse_others(string method, string url)
    {
        var req = new HttpRequestMessage(new HttpMethod(method), url) { Content = method is "PUT" ? Json("{}") : null };
        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").SendAsync(req)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.As(null).SendAsync(
            new HttpRequestMessage(new HttpMethod(method), url) { Content = method is "PUT" ? Json("{}") : null })).StatusCode);
        Assert.Empty(Up.Calls);
    }

    [Fact]
    public async Task Sync_needs_owner_and_user()
    {
        var admin = _app.As("tok-admin");
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync("/api/letterboxd/sync", null)).StatusCode); // no user
        await admin.PutAsync("/api/letterboxd/settings", Json("""{"letterboxdUser":"someone"}"""));
        var res = await admin.PostAsync("/api/letterboxd/sync", null);
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode); // no owner
        Assert.Contains("owner", (await Body(res)).GetProperty("error").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsync("/api/letterboxd/settings", Json("""{"letterboxdUser":"a b"}"""))).StatusCode);
        Assert.DoesNotContain(Up.Calls, c => c.Url.StartsWith(Jf, StringComparison.Ordinal)); // only the background scrape went out
    }

    [Fact]
    public async Task Rss_sync_marks_played_dismisses_and_previews_auto_remove()
    {
        await Setup();
        Up.On(HttpMethod.Get, "https://letterboxd.com/someone/rss/", _ => new HttpResponseMessage(HttpStatusCode.OK)
            { Content = new StringContent(LbFixtures.Rss, Encoding.UTF8, "application/rss+xml") });
        Up.Get(MoviesUrl, """
            {"Items":[
              {"Id":"jfheat","Name":"Heat","Type":"Movie","ProductionYear":1995,"ProviderIds":{"Tmdb":"949"},"DateCreated":"2024-01-01T00:00:00Z","UserData":{"Played":false}},
              {"Id":"jfdune","Name":"Dune: Part Two","Type":"Movie","ProviderIds":{"Tmdb":"693134"},"UserData":{"Played":true,"LastPlayedDate":"2025-12-07T00:00:00Z"}}
            ]}
            """);
        Up.Status(HttpMethod.Post, Jf + "/UserPlayedItems/jfheat*", HttpStatusCode.OK);

        var res = await _app.As("tok-admin").PostAsync("/api/letterboxd/sync", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var r = await Body(res);
        Assert.Equal("rss", r.GetProperty("source").GetString());
        Assert.Equal(2, r.GetProperty("read").GetInt32());
        Assert.Equal(2, r.GetProperty("added").GetInt32());
        Assert.Equal(1, r.GetProperty("marked").GetInt32());
        Assert.Equal(1, r.GetProperty("alreadyPlayed").GetInt32());
        Assert.Equal(2, r.GetProperty("dismissed").GetInt32());

        var mark = Assert.Single(Up.CallsTo(HttpMethod.Post, Jf + "/UserPlayedItems/"));
        Assert.Equal(Jf + "/UserPlayedItems/jfheat?userId=owner1&datePlayed=2025-11-01T12%3A00%3A00Z", mark.Url);
        Assert.Equal("MediaBrowser Token=\"jf-key\"", mark.Auth);

        // Heat watched 2025-11-01 + 7 days: auto-remove would delete it on the next run.
        var preview = r.GetProperty("autoRemoveWouldDelete");
        Assert.False(preview.GetProperty("enabled").GetBoolean());
        Assert.Equal(1, preview.GetProperty("count").GetInt32());
        Assert.Equal(1, preview.GetProperty("fromLetterboxd").GetInt32());
        Assert.Equal("jfheat", preview.GetProperty("items")[0].GetProperty("itemId").GetString());
        Assert.DoesNotContain(Up.Calls, c => c.Method == HttpMethod.Delete); // preview only

        var dismissed = (await Body(await _app.As("tok-admin").GetAsync("/api/discover/dismissed"))).EnumerateArray().ToList();
        Assert.Empty(dismissed); // they belong to the owner profile, not the caller
        var store = _app.Services.GetRequiredService<Store>();
        Assert.Equal([("movie", 693134), ("movie", 949)], store.DismissedKeys("owner1").OrderByDescending(k => k.TmdbId).ToArray());
        Assert.Equal("watched", store.GetDismissed("owner1")[0].Reason);
        Assert.Equal("jfheat", store.GetLetterboxdEntry(949)!.JellyfinId);
        Assert.NotNull(store.GetLetterboxdEntry(949)!.MarkedAt);
        Assert.Null(store.GetLetterboxdEntry(693134)!.MarkedAt);

        // Status, and the movie page's entry for any signed-in user.
        var status = await Body(await _app.As("tok-admin").GetAsync("/api/letterboxd/status"));
        Assert.True(status.GetProperty("available").GetBoolean());
        Assert.Equal("someone", status.GetProperty("settings").GetProperty("letterboxdUser").GetString());
        Assert.True(status.GetProperty("settings").GetProperty("letterboxdEnabled").GetBoolean());
        Assert.Equal("owner1", status.GetProperty("ownerUserId").GetString());
        Assert.Equal(2, status.GetProperty("entries").GetInt32());
        Assert.Equal(1, status.GetProperty("marked").GetInt32());
        Assert.Equal(1, status.GetProperty("lastSync").GetProperty("marked").GetInt32());
        Assert.Equal(JsonValueKind.Null, status.GetProperty("lastSync").GetProperty("error").ValueKind);

        var entry = await Body(await _app.As("tok-alice").GetAsync("/api/letterboxd/entry/693134"));
        Assert.Equal(4.5, entry.GetProperty("rating").GetDouble());
        Assert.Equal("2025-12-06", entry.GetProperty("watchedDate").GetString());
        Assert.True(entry.GetProperty("rewatch").GetBoolean());
        Assert.True(entry.GetProperty("liked").GetBoolean());
        Assert.StartsWith("Sand & worms.", entry.GetProperty("review").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await _app.As("tok-alice").GetAsync("/api/letterboxd/entry/1")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").GetAsync("/api/letterboxd/entry/0")).StatusCode);

        // A second sync changes nothing and does not mark again.
        Up.Get(MoviesUrl, """{"Items":[{"Id":"jfheat","Name":"Heat","Type":"Movie","ProviderIds":{"Tmdb":"949"},"UserData":{"Played":false}}]}""");
        var again = await Body(await _app.As("tok-admin").PostAsync("/api/letterboxd/sync", null));
        Assert.Equal(0, again.GetProperty("added").GetInt32());
        Assert.Equal(0, again.GetProperty("marked").GetInt32()); // un-marked by the owner since: left alone
        Assert.Equal(0, again.GetProperty("dismissed").GetInt32());
        Assert.Single(Up.CallsTo(HttpMethod.Post, Jf + "/UserPlayedItems/"));
    }

    [Fact]
    public async Task Mark_falls_back_to_the_old_route_on_404()
    {
        await Setup();
        Up.On(HttpMethod.Get, "https://letterboxd.com/someone/rss/", _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(LbFixtures.Rss) });
        Up.Get(MoviesUrl, """{"Items":[{"Id":"jfheat","Name":"Heat","Type":"Movie","ProviderIds":{"Tmdb":"949"},"UserData":{"Played":false}}]}""");
        Up.Status(HttpMethod.Post, Jf + "/UserPlayedItems/*", HttpStatusCode.NotFound);
        Up.Status(HttpMethod.Post, Jf + "/Users/owner1/PlayedItems/jfheat?datePlayed=2025-11-01T12%3A00%3A00Z", HttpStatusCode.OK);
        var r = await Body(await _app.As("tok-admin").PostAsync("/api/letterboxd/sync", null));
        Assert.Equal(1, r.GetProperty("marked").GetInt32());
        Assert.Single(Up.CallsTo(HttpMethod.Post, Jf + "/Users/owner1/PlayedItems/"));
    }

    [Fact]
    public async Task Letterboxd_failure_is_502_and_recorded()
    {
        await Setup();
        Up.Status(HttpMethod.Get, "https://letterboxd.com/someone/rss/", HttpStatusCode.NotFound);
        Assert.Equal(HttpStatusCode.BadGateway, (await _app.As("tok-admin").PostAsync("/api/letterboxd/sync", null)).StatusCode);
        var status = await Body(await _app.As("tok-admin").GetAsync("/api/letterboxd/status"));
        Assert.Contains("someone", status.GetProperty("lastSync").GetProperty("error").GetString());
    }

    [Fact]
    public async Task Import_matches_library_then_tmdb_and_lists_unmatched()
    {
        await Setup(user: null);
        Up.Get(MoviesUrl, """{"Items":[{"Id":"jfheat","Name":"Heat","Type":"Movie","ProductionYear":1995,"ProviderIds":{"Tmdb":"949"},"DateCreated":"2026-01-01T00:00:00Z","UserData":{"Played":false}}]}""");
        Up.Status(HttpMethod.Post, Jf + "/UserPlayedItems/jfheat*", HttpStatusCode.OK);
        string Search(string q, int? year) => RequestService.TmdbBase + "/search/movie?query=" + Uri.EscapeDataString(q) + (year is null ? "" : "&year=" + year) + "&include_adult=false&api_key=" + V3Key;
        Up.Get(Search("Arrival", 2016), """{"results":[{"id":329865,"title":"Arrival","release_date":"2016-11-10","poster_path":"/arr.jpg"}]}""");
        Up.Get(Search("Amélie", 2001), """{"results":[{"id":194,"title":"Amélie","original_title":"Le Fabuleux Destin d'Amélie Poulain","release_date":"2001-04-25"}]}""");
        Up.Get(Search("Obscure Film", 1971), """{"results":[]}""");
        Up.Get(Search("Obscure Film", null), """{"results":[{"id":5,"title":"Something Else","release_date":"1980-01-01"}]}""");

        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(LbFixtures.Export());
        file.Headers.ContentType = new MediaTypeHeaderValue("application/zip");
        form.Add(file, "file", "letterboxd-export.zip");
        var res = await _app.As("tok-admin").PostAsync("/api/letterboxd/import", form);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var r = await Body(res);
        Assert.Equal("export", r.GetProperty("source").GetString());
        Assert.Equal(4, r.GetProperty("read").GetInt32());
        Assert.Equal(3, r.GetProperty("matched").GetInt32());
        Assert.Equal(1, r.GetProperty("unmatched").GetInt32());
        Assert.Equal(1, r.GetProperty("marked").GetInt32()); // the import marks even though Heat was added later
        Assert.Equal(3, r.GetProperty("dismissed").GetInt32());
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Search("Heat", 1995))); // found in the library
        Assert.Equal(Jf + "/UserPlayedItems/jfheat?userId=owner1&datePlayed=2023-05-01T12%3A00%3A00Z", Up.CallsTo(HttpMethod.Post, Jf).Single().Url);

        var store = _app.Services.GetRequiredService<Store>();
        Assert.Equal(4.5, store.GetLetterboxdEntry(949)!.Rating);
        Assert.Equal("https://image.tmdb.org/t/p/w342/arr.jpg", store.GetLetterboxdEntry(329865)!.PosterUrl);
        var status = await Body(await _app.As("tok-admin").GetAsync("/api/letterboxd/status"));
        var un = Assert.Single(status.GetProperty("unmatched").EnumerateArray());
        Assert.Equal("Obscure Film", un.GetProperty("name").GetString());
        Assert.Equal("not found on TMDB", un.GetProperty("reason").GetString());
        Assert.Equal(3, status.GetProperty("fromExport").GetInt32());
        Assert.Equal("export", status.GetProperty("lastResult").GetProperty("source").GetString());

        Assert.Equal(HttpStatusCode.NoContent, (await _app.As("tok-admin").DeleteAsync("/api/letterboxd/unmatched")).StatusCode);
        Assert.Empty((await Body(await _app.As("tok-admin").GetAsync("/api/letterboxd/status"))).GetProperty("unmatched").EnumerateArray());

        // Re-import: known films reuse their TMDB id (no new searches for them).
        var searches = Up.CallsTo(HttpMethod.Get, RequestService.TmdbBase).Count();
        var again = await _app.As("tok-admin").PostAsync("/api/letterboxd/import", new ByteArrayContent(LbFixtures.Export()));
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        Assert.Equal(searches + 2, Up.CallsTo(HttpMethod.Get, RequestService.TmdbBase).Count()); // only Obscure Film again
    }

    [Fact]
    public async Task Import_rejects_junk_and_oversize()
    {
        await Setup(user: null);
        Up.Get(MoviesUrl, """{"Items":[]}""");
        var admin = _app.As("tok-admin");
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync("/api/letterboxd/import", new ByteArrayContent(Encoding.UTF8.GetBytes("not a zip")))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync("/api/letterboxd/import", new ByteArrayContent([]))).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge,
            (await admin.PostAsync("/api/letterboxd/import", new ByteArrayContent(new byte[LetterboxdExport.MaxZipBytes + 1]))).StatusCode);
    }
}

internal static class LbHtml
{
    public static string Grid(string user, string path, int lastPage, params string[] slugs)
    {
        var sb = new StringBuilder("<html><body><ul class=\"poster-list\">");
        foreach (var s in slugs)
            sb.Append($"<li class=\"poster-container\"><div class=\"react-component\" data-component-class=\"LazyPoster\" data-item-name=\"{s} (2000)\" data-item-slug=\"{s}\" data-item-link=\"/film/{s}/\"></div></li>");
        sb.Append("</ul><div class=\"pagination\">");
        for (var p = 2; p <= lastPage; p++) sb.Append($"<li class=\"paginate-page\"><a href=\"/{user}/{path}page/{p}/\">{p}</a></li>");
        return sb.Append("</div></body></html>").ToString();
    }

    public static string Film(int tmdb, string type, string title, int year, string? rating, string? poster = null, string? imdb = null) => $$"""
        <html><head>
        <meta property="og:title" content="{{title}} ({{year}})" />
        <meta name="twitter:label1" content="Directed by" /><meta name="twitter:data1" content="Someone" />
        {{(rating is null ? "" : $"<meta name=\"twitter:label2\" content=\"Average rating\" /><meta name=\"twitter:data2\" content=\"{rating} out of 5\" />")}}
        <script type="application/ld+json">{"@type":"Movie",{{(poster is null ? "" : $"\"image\":\"{poster}\",")}}"name":"{{title}}"}</script>
        </head><body data-tmdb-id="{{tmdb}}" data-tmdb-type="{{type}}">
        <span class="releasedate"><a href="/films/year/{{year}}/">{{year}}</a></span>
        {{(imdb is null ? "" : $"<a href=\"http://www.imdb.com/title/{imdb}/maindetails\" data-track-action=\"IMDb\">IMDb</a>")}}
        </body></html>
        """;
}

public class LetterboxdHtmlTests
{
    [Fact]
    public void Grid_reads_slugs_in_order_and_the_last_page()
    {
        var (slugs, last) = LetterboxdHtml.Grid(LbHtml.Grid("someone", "watchlist/", 20, "elsinore", "godzilla-minus-zero", "elsinore"));
        Assert.Equal(["elsinore", "godzilla-minus-zero"], slugs);
        Assert.Equal(20, last);
        Assert.Equal(1, LetterboxdHtml.Grid("<html></html>").LastPage);
        Assert.Empty(LetterboxdHtml.Grid("""<div data-item-slug="Bad Slug!"></div>""").Slugs);
    }

    [Fact]
    public void Film_page_details()
    {
        var f = LetterboxdHtml.Film("avatar", LbHtml.Film(19995, "movie", "Avatar", 2009, "3.78",
            "https://a.ltrbxd.com/resized/film-poster/avatar-0-600-0-900-crop.jpg?v=1", "tt0499549"));
        Assert.Equal(new LetterboxdFilmInfo("avatar", 19995, "movie", "Avatar", 2009, 3.78,
            "https://a.ltrbxd.com/resized/film-poster/avatar-0-600-0-900-crop.jpg?v=1", "tt0499549"), f);

        var tv = LetterboxdHtml.Film("show", LbHtml.Film(1399, "tv", "Tom &amp; Jerry (Show)", 2011, null));
        Assert.Equal("tv", tv.TmdbType);
        Assert.Equal("Tom & Jerry (Show)", tv.Title);
        Assert.Null(tv.AvgRating);
        Assert.Null(tv.Poster);
        Assert.Null(tv.ImdbId);

        var none = LetterboxdHtml.Film("x", "<html>nothing</html>");
        Assert.Null(none.TmdbId);
        Assert.Null(none.TmdbType);
        Assert.Equal(4.1, LetterboxdHtml.Film("y", "<script>{\"ratingValue\":4.1}</script>").AvgRating);
    }

    [Theory]
    [InlineData("Avatar (2009)", "Avatar", 2009)]
    [InlineData("Blade Runner 2049 (2017)", "Blade Runner 2049", 2017)]
    [InlineData("No Year", "No Year", null)]
    public void Name_and_year(string s, string title, int? year) => Assert.Equal((title, year), LetterboxdHtml.SplitNameYear(s));

    private static LetterboxdFilmInfo F(string slug, int? tmdb, string type = "movie", double? rating = null) =>
        new(slug, tmdb, tmdb is null ? null : type, slug, 2000, rating, null, tmdb is null ? null : "tt" + tmdb);

    [Fact]
    public void Watchlist_rows_sort_and_radarr_feed()
    {
        var films = new[] { F("a", 1, rating: 3.5), F("b", 2, "tv", 4.2), F("c", 3), F("d", null), F("e", 5, rating: 4.2) }.ToDictionary(f => f.Slug);
        var rows = LetterboxdLists.Watchlist(["a", "b", "c", "d", "e", "missing"], ["c", "e", "b"], films, new HashSet<int> { 3, 2 });
        Assert.Equal(["a", "b", "e"], rows.Select(r => r.Film.Slug)); // c logged, d no TMDB id; a logged tv id does not hide a series
        Assert.Equal(["movie", "series", "movie"], rows.Select(r => r.Kind));
        Assert.Equal([0, 1, 4], rows.Select(r => r.Rank));
        Assert.Equal([false, true, true], rows.Select(r => r.OnList));

        LetterboxdWatchItem W(string slug, double? rating, int rank) =>
            new("movie", slug, null, null, null, 1, null, "none", null, false, slug, rating, rank, false, "", null);
        var items = new[] { W("a", 3.5, 0), W("b", null, 1), W("e", 4.2, 4), W("f", 4.2, 2) };
        Assert.Equal(["a", "b", "f", "e"], LetterboxdLists.Sort(items, "added").Select(i => i.Slug));
        Assert.Equal(["f", "e", "a", "b"], LetterboxdLists.Sort(items, "rating").Select(i => i.Slug));
        Assert.Equal(items.OrderBy(i => i.Title, StringComparer.OrdinalIgnoreCase).ThenBy(i => i.AddedRank).Select(i => i.Slug),
            LetterboxdLists.Sort(items, "name").Select(i => i.Slug));
        Assert.Equal(items.OrderByDescending(i => i.Year ?? -1).ThenBy(i => i.AddedRank).Select(i => i.Slug),
            LetterboxdLists.Sort(items, "released").Select(i => i.Slug));
        Assert.True(LetterboxdLists.IsSort("released"));
        Assert.False(LetterboxdLists.IsSort("year"));

        var feed = LetterboxdLists.Radarr(["c", "b", "d", "e", "c"], films);
        Assert.Equal([3, 5], feed.Select(f => f.Id)); // tv and id-less films dropped, duplicates once
        Assert.Equal(new RadarrListItem(3, "tt3", "c", "2000", "/film/c/", false), feed[0]);
    }

    [Fact]
    public void Feed_token_compare()
    {
        var t = LetterboxdLists.NewFeedToken();
        Assert.Equal(48, t.Length);
        Assert.True(LetterboxdLists.SameToken(t, t));
        Assert.False(LetterboxdLists.SameToken(t + "x", t));
        Assert.False(LetterboxdLists.SameToken("", ""));
        Assert.False(LetterboxdLists.SameToken(null, t));
    }
}

public class LetterboxdScrapeApiTests : IDisposable
{
    private const string Lb = "https://letterboxd.com";
    private const string Radarr = "http://radarr.test";
    private const string V3Key = "0123456789abcdef0123456789abcdef";

    private readonly TerminalApp _app = new(settings: new()
    {
        ["RADARR_URL"] = Radarr, ["RADARR_API_KEY"] = "radarr-key",
        ["TMDB_API_KEY"] = V3Key,
    });

    public LetterboxdScrapeApiTests() => _app.Services.GetRequiredService<LetterboxdScraper>().Delay = TimeSpan.Zero;
    public void Dispose() => _app.Dispose();

    private FakeHttp Up => _app.Upstream;
    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
    private void Html(string url, string html) =>
        Up.On(HttpMethod.Get, url, _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(html, Encoding.UTF8, "text/html") });

    private void World()
    {
        Html(Lb + "/someone/watchlist/", LbHtml.Grid("someone", "watchlist/", 2, "heat", "the-bear"));
        Html(Lb + "/someone/watchlist/page/2/", LbHtml.Grid("someone", "watchlist/", 2, "dark", "logged-one"));
        Html(Lb + "/someone/list/to-download/", LbHtml.Grid("someone", "list/to-download/", 1, "the-bear", "dark", "only-list"));
        Html(Lb + "/film/heat/", LbHtml.Film(949, "movie", "Heat", 1995, "4.31", "https://a.ltrbxd.com/heat.jpg", "tt0113277"));
        Html(Lb + "/film/the-bear/", LbHtml.Film(2383, "movie", "The Bear", 1988, "3.89", null, "tt0095800"));
        Html(Lb + "/film/dark/", LbHtml.Film(70523, "tv", "Dark", 2017, null));
        Html(Lb + "/film/logged-one/", LbHtml.Film(777, "movie", "Logged", 2001, "2.5"));
        Html(Lb + "/film/only-list/", LbHtml.Film(888, "movie", "Only List", 2002, "3.0"));
        Up.Status(HttpMethod.Get, RequestService.TmdbBase + "/*", HttpStatusCode.NotFound); // other details: Letterboxd only
        Up.Get(RequestService.TmdbBase + "/movie/2383?api_key=" + V3Key, """{"id":2383,"title":"The Bear","overview":"A bear.","poster_path":"/bear.jpg","imdb_id":"tt0095800","original_language":"fr","genres":[{"id":12}]}""");
        Up.Get(Radarr + "/api/v3/movie", """[{"id":12,"title":"Heat","tmdbId":949,"hasFile":true}]""");
        _app.Services.GetRequiredService<Store>().UpsertLetterboxdEntries([new LetterboxdEntry(777, "Logged", 2001, "2025-01-01", null, null, false, false, null, "rss")]);
    }

    private async Task Settings(string json) =>
        Assert.Equal(HttpStatusCode.OK, (await _app.As("tok-admin").PutAsync("/api/letterboxd/settings", Json(json))).StatusCode);

    [Fact]
    public async Task Scrape_fills_watchlist_and_feed()
    {
        World();
        await Settings("""{"letterboxdUser":"Someone","letterboxdList":"to-download"}""");
        Assert.True(await _app.Services.GetRequiredService<LetterboxdScraper>().RunAsync(CancellationToken.None));
        Assert.All(Up.Calls.Where(c => c.Url.StartsWith(Lb, StringComparison.Ordinal)), c => Assert.Null(c.ApiKey));

        var status = await Body(await _app.As("tok-admin").GetAsync("/api/letterboxd/status"));
        var scrape = status.GetProperty("scrape");
        Assert.False(scrape.GetProperty("running").GetBoolean());
        Assert.Equal("idle", scrape.GetProperty("phase").GetString());
        Assert.Equal(5, scrape.GetProperty("done").GetInt32());
        Assert.Equal(5, scrape.GetProperty("total").GetInt32());
        Assert.Equal(JsonValueKind.Null, scrape.GetProperty("error").ValueKind);
        Assert.Equal(4, status.GetProperty("watchlist").GetInt32());
        Assert.Equal(3, status.GetProperty("list").GetInt32());
        Assert.Equal("to-download", status.GetProperty("settings").GetProperty("letterboxdList").GetString());
        var feedUrl = status.GetProperty("feedUrl").GetString()!;
        Assert.StartsWith("/api/letterboxd/radarr-list?token=", feedUrl);

        // Any signed-in user sees the watchlist: logged film gone, Radarr state, TMDB poster over none, Letterboxd poster kept.
        var items = (await Body(await _app.As("tok-alice").GetAsync("/api/letterboxd/watchlist"))).GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(["heat", "the-bear", "dark"], items.Select(i => i.GetProperty("slug").GetString()));
        var heat = items[0];
        Assert.Equal("movie", heat.GetProperty("kind").GetString());
        Assert.Equal(949, heat.GetProperty("tmdbId").GetInt32());
        Assert.Equal("available", heat.GetProperty("state").GetString());
        Assert.Equal(4.31, heat.GetProperty("letterboxdRating").GetDouble());
        Assert.Equal("https://a.ltrbxd.com/heat.jpg", heat.GetProperty("posterUrl").GetString());
        Assert.Equal("https://letterboxd.com/film/heat/", heat.GetProperty("letterboxdUri").GetString());
        Assert.False(heat.GetProperty("onList").GetBoolean());
        Assert.Equal(0, heat.GetProperty("addedRank").GetInt32());
        Assert.Equal(JsonValueKind.Null, heat.GetProperty("jellyfinId").ValueKind);
        var bear = items[1];
        Assert.Equal("none", bear.GetProperty("state").GetString());
        Assert.Equal("https://image.tmdb.org/t/p/w342/bear.jpg", bear.GetProperty("posterUrl").GetString());
        Assert.Equal("A bear.", bear.GetProperty("overview").GetString());
        Assert.True(bear.GetProperty("onList").GetBoolean());
        Assert.Equal("series", items[2].GetProperty("kind").GetString());
        Assert.Equal(JsonValueKind.Null, items[2].GetProperty("letterboxdRating").ValueKind);

        var byRating = (await Body(await _app.As("tok-alice").GetAsync("/api/letterboxd/watchlist?sort=rating"))).GetProperty("items").EnumerateArray();
        Assert.Equal(["heat", "the-bear", "dark"], byRating.Select(i => i.GetProperty("slug").GetString()));
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").GetAsync("/api/letterboxd/watchlist?sort=year")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.As(null).GetAsync("/api/letterboxd/watchlist")).StatusCode);

        // Radarr's feed: no Jellyfin token, the feed token only; movies of the list, in list order.
        var radarr = _app.CreateClient();
        var feed = await radarr.GetAsync(feedUrl);
        Assert.Equal(HttpStatusCode.OK, feed.StatusCode);
        var list = (await Body(feed)).EnumerateArray().ToList();
        Assert.Equal([2383, 888], list.Select(i => i.GetProperty("id").GetInt32()));
        Assert.Equal("tt0095800", list[0].GetProperty("imdb_id").GetString());
        Assert.Equal("The Bear", list[0].GetProperty("title").GetString());
        Assert.Equal("1988", list[0].GetProperty("release_year").GetString());
        Assert.Equal("/film/the-bear/", list[0].GetProperty("clean_title").GetString());
        Assert.False(list[0].GetProperty("adult").GetBoolean());
        Assert.Equal(JsonValueKind.Null, list[1].GetProperty("imdb_id").ValueKind);
        Assert.Equal(HttpStatusCode.Unauthorized, (await radarr.GetAsync("/api/letterboxd/radarr-list?token=wrong")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await radarr.GetAsync("/api/letterboxd/radarr-list")).StatusCode);

        // A second run fetches no film page again (details are fresh).
        var pages = Up.CallsTo(HttpMethod.Get, Lb + "/film/").Count();
        Assert.True(await _app.Services.GetRequiredService<LetterboxdScraper>().RunAsync(CancellationToken.None));
        Assert.Equal(pages, Up.CallsTo(HttpMethod.Get, Lb + "/film/").Count());
    }

    [Fact]
    public async Task Missing_list_is_reported_and_feed_is_empty_before_a_token()
    {
        World();
        Up.Status(HttpMethod.Get, Lb + "/someone/list/nope/", HttpStatusCode.NotFound);
        await Settings("""{"letterboxdUser":"someone","letterboxdList":"nope"}""");
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.CreateClient().GetAsync("/api/letterboxd/radarr-list?token=")).StatusCode);
        Assert.True(await _app.Services.GetRequiredService<LetterboxdScraper>().RunAsync(CancellationToken.None));
        var status = await Body(await _app.As("tok-admin").GetAsync("/api/letterboxd/status"));
        Assert.Contains("nope", status.GetProperty("scrape").GetProperty("error").GetString());
        Assert.Equal(0, status.GetProperty("list").GetInt32());
        Assert.Equal(4, status.GetProperty("watchlist").GetInt32());
    }

    [Theory]
    [InlineData("""{"letterboxdList":"Bad List"}""")]
    [InlineData("""{"letterboxdList":""}""")]
    [InlineData("""{"letterboxdList":5}""")]
    public async Task Bad_list_setting_is_400(string body) =>
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-admin").PutAsync("/api/letterboxd/settings", Json(body))).StatusCode);

    [Fact]
    public async Task Sync_starts_the_scrape_in_the_background()
    {
        World();
        await Settings("""{"letterboxdUser":"someone"}""");
        var res = await _app.As("tok-admin").PostAsync("/api/letterboxd/sync", null);
        Assert.Equal(HttpStatusCode.NotImplemented, res.StatusCode); // no JELLYFIN_API_KEY: no RSS part, the scrape still runs
        var scraper = _app.Services.GetRequiredService<LetterboxdScraper>();
        for (var i = 0; i < 200 && (scraper.Status.Running || scraper.Status.FinishedAt is null); i++) await Task.Delay(25);
        Assert.Equal(4, _app.Services.GetRequiredService<Store>().GetLetterboxdMembership(list: false).Count);
    }
}
