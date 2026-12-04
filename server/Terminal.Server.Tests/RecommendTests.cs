using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Terminal.Server;

namespace Terminal.Server.Tests;

public class RecommendMapTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 1, 0, 0, 0, TimeSpan.Zero);

    private static JfItem Ep(string seriesId, int day, string seriesName = "Show") => new()
    {
        Id = "ep" + seriesId + day, Type = "Episode", SeriesId = seriesId, SeriesName = seriesName,
        UserData = new JfUserData { Played = true, LastPlayedDate = T0.AddDays(day) },
    };

    private static JfItem Movie(string id, int day, string? tmdb = null, string name = "Film") => new()
    {
        Id = id, Type = "Movie", Name = name, ProviderIds = tmdb is null ? null : new() { ["Tmdb"] = tmdb },
        UserData = new JfUserData { LastPlayedDate = T0.AddDays(day) },
    };

    private static JfItem Series(string id, string name, Dictionary<string, string?> ids) => new() { Id = id, Type = "Series", Name = name, ProviderIds = ids };

    private static RecSeed Seed(string kind, int tmdb, int day, string title = "S") => new(kind, tmdb, null, null, title, T0.AddDays(day), "watched");

    [Fact]
    public void Episodes_group_to_their_series_at_the_latest_date()
    {
        var byId = new Dictionary<string, JfItem>
        {
            ["s1"] = Series("s1", "Frieren", new() { ["Tmdb"] = "209867" }),
            ["s2"] = Series("s2", "Shogun", new() { ["Tvdb"] = "391153" }),
        };
        var seeds = RecommendMap.SeedsFromJellyfin([Ep("s1", 1), Ep("s2", 3), Ep("s1", 5), Ep("s1", 2), Movie("m1", 4, "438631", "Dune")], [], byId);
        Assert.Equal(["Frieren", "Dune", "Shogun"], seeds.Select(s => s.Title));
        Assert.Equal(T0.AddDays(5), seeds[0].At);
        Assert.Equal(("series", 209867), (seeds[0].Kind, seeds[0].Tmdb!.Value));
        Assert.Equal(391153, seeds[2].Tvdb);
        Assert.Null(seeds[2].Tmdb);
        Assert.All(seeds, s => Assert.Equal("watched", s.Reason));
    }

    [Fact]
    public void Resume_items_count_and_missing_ids_come_from_byId()
    {
        var byId = new Dictionary<string, JfItem>
        {
            ["s1"] = Series("s1", "Frieren", new() { ["Tmdb"] = "209867" }),
            ["m2"] = new() { Id = "m2", Type = "Movie", ProviderIds = new() { ["Imdb"] = "tt1160419" } },
        };
        var seeds = RecommendMap.SeedsFromJellyfin([], [Ep("s1", 2), Movie("m2", 6, name: "Dune")], byId);
        Assert.Equal(2, seeds.Count);
        Assert.Equal("Dune", seeds[0].Title);
        Assert.Equal("tt1160419", seeds[0].Imdb);
        Assert.Equal("Frieren", seeds[1].Title);
        // An episode whose series is unknown, or an item without any id, is no seed.
        Assert.Empty(RecommendMap.SeedsFromJellyfin([Ep("gone", 1), Movie("m3", 1)], [], new Dictionary<string, JfItem>()));
    }

    [Fact]
    public void Watched_marks_merge_with_history_by_date()
    {
        var jf = new List<RecSeed> { Seed("series", 1, 1, "Old"), Seed("series", 2, 5, "New") };
        var marks = RecommendMap.SeedsFromWatchedMarks([
            new DismissedEntry("movie", 10, "watched", "Plex film", 2020, null, false, "2026-11-04T00:00:00Z"),
            new DismissedEntry("series", 11, "not_interested", "Nope", null, null, false, "2026-11-09T00:00:00Z"),
        ]);
        Assert.Single(marks);
        var merged = RecommendMap.MergeSeeds(jf, marks, [Seed("movie", 99, 9, "Fav")]);
        Assert.Equal(["New", "Plex film", "Old"], merged.Select(s => s.Title));
    }

    [Fact]
    public void Favorites_only_without_history()
    {
        var favs = RecommendMap.SeedsFromFavorites([
            new JfItem { Id = "f", Type = "Series", Name = "Fav", ProviderIds = new() { ["Tmdb"] = "5" } },
            new JfItem { Id = "e", Type = "Episode", Name = "Ep", ProviderIds = new() { ["Tmdb"] = "6" } },
        ]);
        Assert.Equal("favorite", Assert.Single(favs).Reason);
        Assert.Equal(["Fav"], RecommendMap.MergeSeeds([], [], favs).Select(s => s.Title));
        Assert.Equal(["X"], RecommendMap.MergeSeeds([Seed("movie", 1, 1, "X")], [], favs).Select(s => s.Title));
        Assert.Empty(RecommendMap.MergeSeeds([], [], null));
    }

    [Fact]
    public async Task Pick_seeds_dedups_and_rows_are_capped()
    {
        var seeds = new List<RecSeed>
        {
            Seed("movie", 1, 9, "M1"), Seed("movie", 2, 8, "M2"), Seed("series", 3, 7, "S3"), Seed("series", 3, 6, "S3 again"),
            Seed("series", 4, 5, "S4"), Seed("series", 5, 4, "S5"), Seed("series", 6, 3, "S6"),
        };
        var picked = RecommendMap.PickSeeds(seeds);
        Assert.Equal(["M1", "M2", "S3", "S4", "S5", "S6"], picked.Select(s => s.Title));
        Assert.Equal(3, RecommendMap.PickSeeds(seeds, 3).Count);

        var asked = new List<string>();
        var rows = await RecommendMap.BuildRowsAsync(picked, s =>
        {
            asked.Add(s.Title);
            return Task.FromResult<List<DiscoverItem>?>(s.Title == "S4" ? null : []);
        });
        Assert.Equal(["M1", "S3", "S5"], rows.Select(r => r.Seed));
        Assert.Equal(["M1", "S3", "S4", "S5"], asked); // M2 skipped by the movie cap, S6 never needed
        Assert.Equal("movie", rows[0].SeedKind);
    }

    private static TmdbItem Rec(int id, string? poster = "/p.jpg", bool anime = false) => new()
    {
        Id = id, Name = "T" + id, PosterPath = poster, FirstAirDate = "2020-01-01",
        GenreIds = anime ? [16] : [18], OriginalLanguage = anime ? "ja" : "en",
    };

    [Fact]
    public void Filter_excludes_dedupes_and_needs_four()
    {
        var exclude = new HashSet<(string, int)> { ("series", 2) };
        var seen = new HashSet<(string, int)> { ("series", 3) };
        var recs = new[] { Rec(1), Rec(2), Rec(3), Rec(4, null), Rec(5), Rec(5), Rec(6), Rec(7, anime: true), Rec(8) };
        var items = RecommendMap.Filter(recs, "series", exclude, seen, [])!;
        Assert.Equal([1, 5, 6, 7, 8], items.Select(i => i.TmdbId!.Value));
        Assert.All(items, i => Assert.Equal("none", i.State));
        Assert.True(items.Single(i => i.TmdbId == 7).Anime);
        Assert.False(items.Single(i => i.TmdbId == 1).Anime);
        Assert.Contains(("series", 8), seen);

        // A second row with the same titles is now too short.
        Assert.Null(RecommendMap.Filter(recs, "series", exclude, seen, []));
        // A movie row is a different kind: series ids do not clash.
        Assert.Equal(4, RecommendMap.Filter(recs, "movie", exclude, seen, [], take: 4)!.Count);
        Assert.Null(RecommendMap.Filter([Rec(1), Rec(2), Rec(3)], "movie", new HashSet<(string, int)>(), new HashSet<(string, int)>(), []));
    }
}

/// <summary>GET /api/discover/because with Jellyfin, Radarr, Sonarr and TMDB faked.</summary>
public class RecommendApiTests : IDisposable
{
    private const string Jf = "http://jf.test:8096";
    private const string Radarr = "http://radarr.test";
    private const string Sonarr = "http://sonarr.test";
    private const string Tmdb = RequestService.TmdbBase;
    private const string V3Key = "0123456789abcdef0123456789abcdef";
    private const string Key = "&api_key=" + V3Key;

    private readonly TerminalApp _app = new(settings: new()
    {
        ["RADARR_URL"] = Radarr, ["RADARR_API_KEY"] = "radarr-key",
        ["SONARR_URL"] = Sonarr, ["SONARR_API_KEY"] = "sonarr-key",
        ["TMDB_API_KEY"] = V3Key,
    });
    private FakeHttp Up => _app.Upstream;

    public void Dispose() => _app.Dispose();

    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
    private HttpClient Admin => _app.As("tok-admin");

    private const string Played = Jf + "/Items?recursive=true&includeItemTypes=Episode*";
    private const string ById = Jf + "/Items?ids=*";

    private void Jellyfin(string played = "[]", string series = "[]", string resume = "[]", string favorites = "[]", string library = "[]")
    {
        Up.Get(Played, $$"""{"Items":{{played}}}""");
        Up.Get(ById, $$"""{"Items":{{series}}}""");
        Up.Get(Jf + "/UserItems/Resume*", $$"""{"Items":{{resume}}}""");
        Up.Get(Jf + "/Items?recursive=true&isFavorite=true*", $$"""{"Items":{{favorites}}}""");
        Up.Get(Jf + "/Items?recursive=true&includeItemTypes=Movie*", $$"""{"Items":{{library}}}""");
        Up.Get(Radarr + "/api/v3/movie", "[]");
        Up.Get(Sonarr + "/api/v3/series", "[]");
    }

    private static string Recs(params int[] ids) =>
        $$"""{"results":[{{string.Join(",", ids.Select(i => $$"""{"id":{{i}},"name":"T{{i}}","title":"T{{i}}","poster_path":"/p{{i}}.jpg"}"""))}}]}""";

    private static string EpisodeOf(string seriesId, string date) =>
        $$$"""{"Id":"e-{{{seriesId}}}-{{{date}}}","Type":"Episode","SeriesId":"{{{seriesId}}}","SeriesName":"Show","UserData":{"Played":true,"LastPlayedDate":"{{{date}}}"}}""";

    [Fact]
    public async Task Tvdb_only_seed_goes_through_find_then_recommendations()
    {
        Jellyfin(played: $"[{EpisodeOf("s1", "2026-11-20T10:00:00Z")}]",
            series: """[{"Id":"s1","Type":"Series","Name":"Shogun","ProviderIds":{"Tvdb":"391153"}}]""",
            library: """[{"Id":"x","Type":"Series","ProviderIds":{"Tmdb":"102"}}]""");
        Up.Get(Sonarr + "/api/v3/series", """[{"id":1,"tvdbId":5,"tmdbId":101}]""");
        Up.Get(Tmdb + "/find/391153?external_source=tvdb_id" + Key, """{"movie_results":[],"tv_results":[{"id":126308,"name":"Shogun"}]}""");
        Up.Get(Tmdb + "/tv/126308/recommendations?page=1" + Key, Recs(101, 102, 126308, 103, 104, 105, 106));

        var res = await Admin.GetAsync("/api/discover/because");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var row = Assert.Single((await Body(res)).GetProperty("rows").EnumerateArray());
        Assert.Equal("Shogun", row.GetProperty("seed").GetString());
        Assert.Equal("series", row.GetProperty("seedKind").GetString());
        Assert.Equal("watched", row.GetProperty("reason").GetString());
        // Sonarr (101), Jellyfin (102) and the seed itself are left out.
        Assert.Equal([103, 104, 105, 106], row.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("tmdbId").GetInt32()));
        Assert.All(Up.CallsTo(HttpMethod.Get, Jf), c => Assert.Equal("MediaBrowser Token=\"tok-admin\"", c.Auth));
        Assert.Contains(Up.CallsTo(HttpMethod.Get, Jf + "/Items?recursive=true&includeItemTypes=Episode"), c => c.Url.Contains("userId=admin"));
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Tmdb + "/tv/126308/similar"));
    }

    [Fact]
    public async Task Non_admin_is_forbidden()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").GetAsync("/api/discover/because")).StatusCode);
    }

    [Fact]
    public async Task No_tmdb_key_is_501()
    {
        using var app = new TerminalApp(settings: new() { ["RADARR_URL"] = Radarr, ["RADARR_API_KEY"] = "k" });
        Assert.Equal(HttpStatusCode.NotImplemented, (await app.As("tok-admin").GetAsync("/api/discover/because")).StatusCode);
    }

    [Fact]
    public async Task No_history_is_200_with_no_rows()
    {
        Jellyfin();
        var res = await Admin.GetAsync("/api/discover/because");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(0, (await Body(res)).GetProperty("rows").GetArrayLength());
        Assert.Single(Up.CallsTo(HttpMethod.Get, Jf + "/Items?recursive=true&isFavorite=true"));
        Assert.Empty(Up.CallsTo(HttpMethod.Get, Tmdb));
    }

    [Fact]
    public async Task Favorites_seed_when_there_is_no_history()
    {
        Jellyfin(favorites: """[{"Id":"f","Type":"Movie","Name":"Dune","ProviderIds":{"Tmdb":"438631"}}]""");
        Up.Get(Tmdb + "/movie/438631/recommendations?page=1" + Key, """{"results":[]}""");
        Up.Get(Tmdb + "/movie/438631/similar?page=1" + Key, Recs(1, 2, 3, 4));
        var row = Assert.Single((await Body(await Admin.GetAsync("/api/discover/because"))).GetProperty("rows").EnumerateArray());
        Assert.Equal("favorite", row.GetProperty("reason").GetString());
        Assert.Equal("movie", row.GetProperty("items")[0].GetProperty("kind").GetString());
    }

    [Fact]
    public async Task Rows_carry_argentine_providers_and_nothing_when_unknown()
    {
        Jellyfin(favorites: """[{"Id":"f","Type":"Movie","Name":"Dune","ProviderIds":{"Tmdb":"438631"}}]""");
        Up.Get(Tmdb + "/movie/438631/recommendations?page=1" + Key, Recs(1, 2, 3, 4));
        Up.Get(Tmdb + "/movie/1/watch/providers" + Key.Replace('&', '?'), """{"results":{"AR":{"flatrate":[{"provider_name":"Netflix","display_priority":1}]}}}""");
        Up.Get(Tmdb + "/movie/2/watch/providers" + Key.Replace('&', '?'), """{"results":{"US":{"flatrate":[{"provider_name":"Hulu"}]}}}""");
        var row = Assert.Single((await Body(await Admin.GetAsync("/api/discover/because"))).GetProperty("rows").EnumerateArray());
        var items = row.GetProperty("items").EnumerateArray().ToList();
        Assert.Equal("Netflix", items[0].GetProperty("providers")[0].GetProperty("name").GetString());
        // No AR entry (2) and failed lookups (3, 4: unmatched) both mean no providers at all.
        Assert.All(items.Skip(1), i => Assert.True(!i.TryGetProperty("providers", out var p) || p.ValueKind == System.Text.Json.JsonValueKind.Null));
    }

    [Fact]
    public async Task Failing_seed_is_skipped_and_second_call_hits_the_cache()
    {
        Jellyfin(played: $"[{EpisodeOf("s1", "2026-11-20T10:00:00Z")},{EpisodeOf("s2", "2026-11-19T10:00:00Z")}]",
            series: """[{"Id":"s1","Type":"Series","Name":"Broken","ProviderIds":{"Tmdb":"1"}},{"Id":"s2","Type":"Series","Name":"Good","ProviderIds":{"Tmdb":"2"}}]""");
        Up.Status(HttpMethod.Get, Tmdb + "/tv/1/recommendations?page=1" + Key, HttpStatusCode.InternalServerError);
        Up.Get(Tmdb + "/tv/2/recommendations?page=1" + Key, Recs(10, 11, 12, 13, 14));

        var row = Assert.Single((await Body(await Admin.GetAsync("/api/discover/because"))).GetProperty("rows").EnumerateArray());
        Assert.Equal("Good", row.GetProperty("seed").GetString());
        // Provider lookups are their own cache (failed ones are retried), so count everything else.
        int RecCalls() => Up.CallsTo(HttpMethod.Get, Tmdb).Count(c => !c.Url.Contains("/watch/providers"));
        var tmdbCalls = RecCalls();
        var playedCalls = Up.CallsTo(HttpMethod.Get, Jf + "/Items?recursive=true&includeItemTypes=Episode").Count();

        Assert.Single((await Body(await Admin.GetAsync("/api/discover/because"))).GetProperty("rows").EnumerateArray());
        // The good seed's recommendations and the seeds are cached; only the failed seed is asked again.
        Assert.Equal(tmdbCalls + 1, RecCalls());
        Assert.Single(Up.CallsTo(HttpMethod.Get, Tmdb + "/tv/2/recommendations"));
        Assert.Equal(playedCalls, Up.CallsTo(HttpMethod.Get, Jf + "/Items?recursive=true&includeItemTypes=Episode").Count());

        // Invalidating the user re-reads Jellyfin.
        _app.Services.GetRequiredService<RequestService>().InvalidateRecommendations("admin");
        await Admin.GetAsync("/api/discover/because");
        Assert.Equal(playedCalls + 1, Up.CallsTo(HttpMethod.Get, Jf + "/Items?recursive=true&includeItemTypes=Episode").Count());
    }

    [Fact]
    public async Task Jellyfin_down_and_no_marks_is_502()
    {
        Jellyfin();
        Up.Status(HttpMethod.Get, Played, HttpStatusCode.ServiceUnavailable);
        Assert.Equal(HttpStatusCode.BadGateway, (await Admin.GetAsync("/api/discover/because")).StatusCode);
    }

    [Fact]
    public async Task Watched_mark_gives_a_row_without_jellyfin_plays()
    {
        Jellyfin();
        Up.Status(HttpMethod.Get, Played, HttpStatusCode.ServiceUnavailable); // even with Jellyfin down
        Up.Get(Tmdb + "/tv/42/recommendations?page=1" + Key, Recs(42, 50, 51, 52, 53, 60));
        // The endpoint reads dismissals from the Store (U2); the service takes them directly.
        var requests = _app.Services.GetRequiredService<RequestService>();
        var rows = await requests.BecauseAsync("admin", "tok-admin", [
            new DismissedEntry("series", 42, "watched", "The Wire", 2002, null, false, "2026-11-01T00:00:00Z"),
            new DismissedEntry("series", 60, "not_interested", "Nope", null, null, false, "2026-11-02T00:00:00Z"),
        ], CancellationToken.None);
        var row = Assert.Single(rows);
        Assert.Equal(("The Wire", "series", "watched"), (row.Seed, row.SeedKind, row.Reason));
        Assert.Equal([50, 51, 52, 53], row.Items.Select(i => i.TmdbId!.Value));
    }
}
