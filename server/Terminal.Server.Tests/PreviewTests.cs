using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Transit;

namespace Terminal.Server.Tests;

public class PreviewPlannerTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 20, 12, 0, 0, TimeSpan.Zero);

    private static JfItem Ep(string id, string series, int s, int e, string name, DateTimeOffset? played = null, DateTimeOffset? created = null) => new()
    {
        Id = id, Type = "Episode", SeriesId = series, SeriesName = "Show " + series, ParentIndexNumber = s, IndexNumber = e, Name = name,
        DateCreated = created ?? Now.AddDays(-60), UserData = new JfUserData { LastPlayedDate = played },
    };

    private static JfItem Movie(string id, int year, DateTimeOffset? played = null, bool watched = false) => new()
    {
        Id = id, Type = "Movie", Name = "Film " + id, ProductionYear = year, UserData = new JfUserData { LastPlayedDate = played, Played = watched },
    };

    private static readonly Dictionary<string, DateTimeOffset> NoPlays = [];

    [Fact]
    public void Resume_and_next_up_merge_one_per_series_and_order_by_activity()
    {
        var resume = new List<JfItem> { Movie("m1", 2020, Now.AddHours(-5)), Ep("e5", "sA", 1, 5, "Five", Now.AddHours(-1)) };
        var nextUp = new List<JfItem> { Ep("e6", "sA", 1, 6, "Six"), Ep("b3", "sB", 2, 3, "Three") };
        var lastPlayed = new Dictionary<string, DateTimeOffset> { ["sB"] = Now.AddHours(-3), ["sA"] = Now.AddHours(-1) };

        var tiles = PreviewPlanner.Plan(resume, nextUp, lastPlayed, [], [], Now);

        Assert.Equal(["e5", "b3", "m1"], tiles.Select(t => t.ItemId)); // e6 dropped: sA already in progress
        Assert.All(tiles, t => { Assert.Equal("Continue watching", t.Section); Assert.Equal("play", t.Action); Assert.True(t.Playable); });
        Assert.Equal("Show sA", tiles[0].Title);
        Assert.Equal("S1:E5 · Five", tiles[0].Subtitle);
        Assert.Equal("sA", tiles[0].ImageSeriesId);
        Assert.Equal("Film m1", tiles[2].Title);
        Assert.Equal("2020", tiles[2].Subtitle);
        Assert.Null(tiles[2].ImageSeriesId);
    }

    [Fact]
    public void A_new_next_episode_says_so_and_moves_up()
    {
        var resume = new List<JfItem> { Movie("m1", 2020, Now.AddHours(-5)) };
        var nextUp = new List<JfItem> { Ep("e6", "sA", 1, 6, "Six", created: Now.AddHours(-1)) };
        var lastPlayed = new Dictionary<string, DateTimeOffset> { ["sA"] = Now.AddDays(-20) };

        var tiles = PreviewPlanner.Plan(resume, nextUp, lastPlayed, [], [], Now);

        Assert.Equal(["e6", "m1"], tiles.Select(t => t.ItemId));
        Assert.Equal("New episode · S1:E6", tiles[0].Subtitle);
        // Older than 7 days: plain subtitle, ordered by the series' last play.
        tiles = PreviewPlanner.Plan(resume, [Ep("e6", "sA", 1, 6, "Six", created: Now.AddDays(-8))], lastPlayed, [], [], Now);
        Assert.Equal(["m1", "e6"], tiles.Select(t => t.ItemId));
        Assert.Equal("S1:E6 · Six", tiles[1].Subtitle);
    }

    [Fact]
    public void Hidden_entries_stay_hidden_until_played_again()
    {
        var hiddenAt = Now.AddDays(-2).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'");
        var resume = new List<JfItem> { Movie("m1", 2020, Now.AddDays(-3)), Movie("m2", 2021, Now.AddDays(-1)) };
        var nextUp = new List<JfItem> { Ep("e6", "sA", 1, 6, "Six") };
        List<HiddenEntry> hidden = [new("m1", hiddenAt), new("m2", hiddenAt), new("sA", hiddenAt)];

        var tiles = PreviewPlanner.Plan(resume, nextUp, NoPlays, hidden, [], Now);

        Assert.Equal(["m2"], tiles.Select(t => t.ItemId)); // m2 played after the hide; m1 and the series not
    }

    [Fact]
    public void Recently_added_skips_shown_and_watched_and_maps_episodes_to_series()
    {
        var resume = new List<JfItem> { Ep("e5", "sA", 1, 5, "Five", Now.AddHours(-1)) };
        var latest = new List<JfItem>
        {
            new() { Id = "sA", Type = "Series", Name = "Show sA" },             // already in Continue watching
            Movie("m9", 2024),
            Movie("m8", 2023, watched: true),                                    // watched
            new() { Id = "sC", Type = "Series", Name = "Show sC" },
            Ep("c2", "sC", 1, 2, "Two"),                                         // same series as above
            Ep("d1", "sD", 1, 1, "Pilot"),
            new() { Id = "x", Type = "MusicAlbum", Name = "Album" },
        };

        var tiles = PreviewPlanner.Plan(resume, [], NoPlays, [], latest, Now);

        var added = tiles.Where(t => t.Section == "Recently added").ToList();
        Assert.Equal(["m9", "sC", "sD"], added.Select(t => t.ItemId));
        Assert.All(added, t => { Assert.Equal("open", t.Action); Assert.False(t.Playable); Assert.Null(t.ImageSeriesId); });
        Assert.Equal("Show sD", added[2].Title);
    }

    [Fact]
    public void Caps_the_tiles()
    {
        var resume = Enumerable.Range(0, 30).Select(i => Movie("r" + i, 2000, Now.AddMinutes(-i))).ToList();
        var latest = Enumerable.Range(0, 30).Select(i => Movie("l" + i, 2000)).ToList();
        var tiles = PreviewPlanner.Plan(resume, [], NoPlays, [], latest, Now);
        Assert.Equal(PreviewPlanner.MaxContinue, tiles.Count(t => t.Section == "Continue watching"));
        Assert.Equal(PreviewPlanner.MaxTiles, tiles.Count);
    }

    [Fact]
    public void Image_paths_and_candidates()
    {
        var ep = new PreviewTile("s", "t", null, "e1", "s1", "play", true);
        Assert.Equal("/tv/preview/img/e1.jpg?s=s1", PreviewPlanner.ImagePath(ep));
        Assert.Equal("/tv/preview/img/m1.jpg", PreviewPlanner.ImagePath(ep with { ItemId = "m1", ImageSeriesId = null }));
        var c = PreviewImages.Candidates("e1", "s1");
        Assert.StartsWith("/Items/s1/Images/Thumb?", c[0]);
        Assert.StartsWith("/Items/s1/Images/Backdrop?", c[1]);
        Assert.StartsWith("/Items/e1/Images/Primary?", c[2]);
        Assert.StartsWith("/Items/s1/Images/Primary?maxWidth=640&maxHeight=360", c[3]);
        Assert.All(c, u => Assert.Contains("format=Jpg", u));
        Assert.Equal(3, PreviewImages.Candidates("m1", null).Count);
    }

    [Fact]
    public void Jpeg_size_and_fit()
    {
        Assert.Equal((480, 270), PreviewImages.JpegSize(Jpeg.Make(480, 270)));
        Assert.Equal((640, 360), PreviewImages.JpegSize(Jpeg.Make(640, 360, progressive: true)));
        Assert.Null(PreviewImages.JpegSize([0x89, 0x50, 0x4E, 0x47]));
        Assert.True(PreviewImages.Fits(Jpeg.Make(480, 270)));
        Assert.False(PreviewImages.Fits(Jpeg.Make(300, 169)));
        Assert.False(PreviewImages.Fits(Jpeg.Make(240, 720)));
        Assert.False(PreviewImages.Fits(Jpeg.Make(480, 270, padding: 400 * 1024)));
    }

    [Fact]
    public void Picks_the_user()
    {
        List<JfUser> users = [new() { Id = "aaa111", Name = "Alex" }, new() { Id = "bbb222", Name = "Sam" }];
        Assert.Equal("bbb222", PreviewService.PickUser(users, "sam", null, null));
        Assert.Equal("aaa111", PreviewService.PickUser(users, "AAA111", null, null));
        Assert.Null(PreviewService.PickUser(users, "nobody", ["Alex"], "aaa111")); // configured wins, no fallback
        Assert.Equal("bbb222", PreviewService.PickUser(users, null, [null, "ghost", "Sam"], "aaa111"));
        Assert.Equal("aaa111", PreviewService.PickUser(users, null, [], "aaa111"));
        Assert.Null(PreviewService.PickUser(users, null, [], null));
        Assert.Equal("aaa111", PreviewService.PickUser([users[0]], null, null, null));
    }
}

internal static class Jpeg
{
    /// <summary>A minimal JPEG header: SOI, an APP0 (padding), a SOF0 or SOF2 with the size, EOI.</summary>
    public static byte[] Make(int w, int h, bool progressive = false, int padding = 0)
    {
        var b = new List<byte> { 0xFF, 0xD8 };
        var app = 2 + 5 + Math.Min(padding, 60000);
        b.AddRange([0xFF, 0xE0, (byte)(app >> 8), (byte)app, (byte)'J', (byte)'F', (byte)'I', (byte)'F', 0]);
        b.AddRange(new byte[app - 7]);
        b.AddRange([0xFF, progressive ? (byte)0xC2 : (byte)0xC0, 0, 11, 8, (byte)(h >> 8), (byte)h, (byte)(w >> 8), (byte)w, 1, 1, 0x11, 0]);
        // Extra bytes past the header (the "scan"), to reach a byte size.
        if (padding > 60000) b.AddRange(new byte[padding - 60000]);
        b.AddRange([0xFF, 0xD9]);
        return [.. b];
    }
}

public class PreviewApiTests : IDisposable
{
    private const string Jf = "http://jf.test:8096";
    private readonly TerminalApp _app = new(settings: new() { ["JELLYFIN_API_KEY"] = "jf-key", ["TERMINAL_PREVIEW_USER"] = "Alex" });
    public void Dispose() => _app.Dispose();

    private void Jellyfin()
    {
        var recent = DateTimeOffset.UtcNow.AddHours(-1).ToString("o");
        var played = DateTimeOffset.UtcNow.AddHours(-2).ToString("o");
        _app.Upstream
            .Get(Jf + "/Users", """[{"Id":"u1","Name":"Alex"},{"Id":"u2","Name":"Sam"}]""")
            .Get(Jf + "/UserItems/Resume?userId=u1*", """{"Items":[{"Id":"m1","Type":"Movie","Name":"Heat","ProductionYear":1995,"UserData":{"LastPlayedDate":"PLAYED"}}]}""".Replace("PLAYED", played))
            .Get(Jf + "/Shows/NextUp?userId=u1*", """{"Items":[{"Id":"e6","Type":"Episode","Name":"Six","SeriesId":"sA","SeriesName":"Severance","ParentIndexNumber":1,"IndexNumber":6,"DateCreated":"RECENT"}]}""".Replace("RECENT", recent))
            .Get(Jf + "/Items?userId=u1*", """{"Items":[]}""")
            .Get(Jf + "/Items/Latest?userId=u1*", """[{"Id":"m2","Type":"Movie","Name":"Dune","ProductionYear":2021},{"Id":"m1","Type":"Movie","Name":"Heat"}]""");
    }

    [Fact]
    public async Task Preview_lists_continue_watching_and_recently_added()
    {
        Jellyfin();
        var res = await _app.CreateClient().GetAsync("/tv/preview.json");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("no-store", res.Headers.CacheControl?.ToString());
        var p = TransitPreview.FromJson(await res.Content.ReadAsByteArrayAsync())!;

        Assert.Equal(["Continue watching", "Recently added"], p.Sections.Select(s => s.Title));
        var cont = p.Sections[0].Tiles;
        Assert.Equal(["Severance", "Heat"], cont.Select(t => t.Title)); // the new episode counts as the newest activity
        Assert.Equal("New episode · S1:E6", cont[0].Subtitle);
        Assert.Equal("""{"a":"play","id":"e6"}""", cont[0].ActionData);
        Assert.True(cont[0].IsPlayable);
        Assert.Equal("16by9", cont[0].ImageRatio);
        Assert.Equal("http://localhost/tv/preview/img/e6.jpg?s=sA", cont[0].ImageUrl);
        var added = Assert.Single(p.Sections[1].Tiles);
        Assert.Equal("Dune", added.Title);
        Assert.Equal("""{"a":"open","id":"m2"}""", added.ActionData);
        Assert.False(added.IsPlayable);
        Assert.All(_app.Upstream.Calls, c => Assert.Equal("MediaBrowser Token=\"jf-key\"", c.Auth));
        var next = Assert.Single(_app.Upstream.CallsTo(HttpMethod.Get, Jf + "/Shows/NextUp"));
        Assert.Contains("enableResumable=false", next.Url);
        Assert.Contains("enableRewatching=false", next.Url);
    }

    [Fact]
    public async Task Preview_respects_hidden_entries()
    {
        Jellyfin();
        using (var scope = _app.Services.CreateScope())
            scope.ServiceProvider.GetRequiredService<Store>().SetHidden("u1", "sA", DateTimeOffset.UtcNow);
        var p = TransitPreview.FromJson(await _app.CreateClient().GetByteArrayAsync("/tv/preview.json"))!;
        Assert.Equal(["Heat"], p.Sections[0].Tiles.Select(t => t.Title));
    }

    [Fact]
    public async Task Preview_is_empty_when_jellyfin_fails()
    {
        _app.Upstream.Status(HttpMethod.Get, Jf + "/Users", HttpStatusCode.InternalServerError);
        var res = await _app.CreateClient().GetAsync("/tv/preview.json");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty(TransitPreview.FromJson(await res.Content.ReadAsByteArrayAsync())!.Sections);
    }

    [Fact]
    public async Task Images_are_proxied_from_the_first_fitting_candidate()
    {
        var small = Jpeg.Make(300, 169);
        var good = Jpeg.Make(480, 270);
        _app.Upstream
            .Status(HttpMethod.Get, Jf + "/Items/sA/Images/Thumb*", HttpStatusCode.NotFound)
            .On(HttpMethod.Get, Jf + "/Items/sA/Images/Backdrop*", _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(small) })
            .On(HttpMethod.Get, Jf + "/Items/e6/Images/Primary*", _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(good) });
        var client = _app.CreateClient();

        var res = await client.GetAsync("/tv/preview/img/e6.jpg?s=sA");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("image/jpeg", res.Content.Headers.ContentType?.MediaType);
        Assert.Equal(good, await res.Content.ReadAsByteArrayAsync());
        Assert.Equal(3, _app.Upstream.Calls.Count);

        await client.GetAsync("/tv/preview/img/e6.jpg?s=sA"); // cached
        Assert.Equal(3, _app.Upstream.Calls.Count);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tv/preview/img/bad_id.jpg")).StatusCode);
    }
}

public class PreviewOffTests
{
    [Fact]
    public async Task Without_an_api_key_the_preview_is_empty()
    {
        using var app = new TerminalApp();
        var res = await app.CreateClient().GetAsync("/tv/preview.json");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty(TransitPreview.FromJson(await res.Content.ReadAsByteArrayAsync())!.Sections);
        Assert.Equal(HttpStatusCode.NotFound, (await app.CreateClient().GetAsync("/tv/preview/img/m1.jpg")).StatusCode);
        Assert.Empty(app.Upstream.Calls);
    }

    [Fact]
    public async Task With_the_gate_on_the_preview_needs_the_device_key_in_the_url()
    {
        using var app = new GatedApp();
        var admin = app.CreateClient();
        Assert.Equal(HttpStatusCode.Created, (await admin.PostAsJsonAsync("/api/auth/admin/users", new { name = "kai", pin = "1234", jellyfinUser = "alex" })).StatusCode);

        var anon = app.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/tv/preview.json")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/tv/preview/img/m1.jpg")).StatusCode);
        var ok = await anon.GetAsync("/tv/preview.json?k=" + GatedApp.DeviceKey);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(JsonValueKind.Array, JsonDocument.Parse(await ok.Content.ReadAsStringAsync()).RootElement.GetProperty("sections").ValueKind);
    }
}
