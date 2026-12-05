using System.Net;
using System.Text.Json;

namespace Terminal.Server.Tests;

public class TranscodeNotConfiguredTests : IDisposable
{
    private readonly TerminalApp _app = new();
    public void Dispose() => _app.Dispose();

    [Fact]
    public async Task Transcode_is_501_without_unmanic_and_capability_is_off()
    {
        Assert.Equal(HttpStatusCode.NotImplemented, (await _app.As("tok-alice").GetAsync("/api/transcode/mov1")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _app.As("tok-alice").GetAsync("/api/transcode/bad_id")).StatusCode);
        var caps = JsonDocument.Parse(await _app.As("tok-alice").GetStringAsync("/api/capabilities")).RootElement;
        Assert.False(caps.GetProperty("transcode").GetBoolean());
        Assert.Empty(_app.Upstream.Calls);
    }
}

public class TranscodeTests : IDisposable
{
    private const string Jf = "http://jf.test:8096";
    private const string Um = "http://unmanic.test:8888";
    private const string Api = Um + "/unmanic/api/v2";

    private readonly TerminalApp _app = new(settings: new() { ["JELLYFIN_API_KEY"] = "jf-key", ["UNMANIC_URL"] = Um + "/" });
    private FakeHttp Up => _app.Upstream;
    public void Dispose() => _app.Dispose();

    private static async Task<JsonElement> Body(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
    private Task<HttpResponseMessage> Status(string id) => _app.As("tok-alice").GetAsync("/api/transcode/" + id);

    private static string Streams(string codec) => $$"""[{"Type":"Audio","Codec":"ac3"},{"Type":"Video","Codec":"{{codec}}"}]""";

    private void Movie(string codec, string path = "/media/movies/X (2020)/X.mkv") =>
        Up.Get(Jf + "/Items?ids=mov1&fields=Path,MediaStreams",
            $$"""{"Items":[{"Id":"mov1","Type":"Movie","Path":"{{path}}","MediaStreams":{{Streams(codec)}}}]}""");

    private void Idle(string pending = "[]", string history = "[]")
    {
        Up.Get(Api + "/workers/status", """{"workers_status":[{"idle":true,"current_file":"","current_command":"","subprocess":{"percent":"0"}}]}""");
        Up.Json(HttpMethod.Post, Api + "/pending/tasks", $$"""{"results":{{pending}}}""");
        Up.Json(HttpMethod.Post, Api + "/history/tasks", $$"""{"results":{{history}}}""");
    }

    [Fact]
    public async Task Capabilities_include_transcode()
    {
        var caps = JsonDocument.Parse(await _app.As("tok-alice").GetStringAsync("/api/capabilities")).RootElement;
        Assert.True(caps.GetProperty("transcode").GetBoolean());
    }

    [Fact]
    public async Task Movie_with_hevc_is_done()
    {
        Movie("HEVC");
        Idle();
        var b = await Body(await Status("mov1"));
        Assert.Equal("done", b.GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, b.GetProperty("progress").ValueKind);
        Assert.Equal(1, b.GetProperty("done").GetInt32());
        Assert.Equal(1, b.GetProperty("total").GetInt32());
        Assert.Empty(b.GetProperty("episodes").EnumerateArray());
        Assert.Equal("MediaBrowser Token=\"jf-key\"", Up.CallsTo(HttpMethod.Get, Jf + "/Items?ids=mov1").Single().Auth);
    }

    [Fact]
    public async Task Movie_in_a_worker_is_transcoding_with_progress_matched_across_roots()
    {
        Movie("h264");
        Up.Get(Api + "/workers/status", """
            {"workers_status":[
              {"idle":true,"current_file":"","current_command":"","subprocess":{"percent":"0"}},
              {"idle":false,"current_file":"X.mkv","current_command":"ffmpeg -hide_banner -i '/library/Movies/X (2020)/X.mkv' -c:v hevc_nvenc out.mkv","subprocess":{"percent":"42"}}]}
            """);
        Up.Json(HttpMethod.Post, Api + "/pending/tasks", """{"results":[]}""");
        Up.Json(HttpMethod.Post, Api + "/history/tasks", """{"results":[]}""");
        var b = await Body(await Status("mov1"));
        Assert.Equal("transcoding", b.GetProperty("status").GetString());
        Assert.Equal(42, b.GetProperty("progress").GetInt32());
        Assert.Equal(0, b.GetProperty("done").GetInt32());
    }

    [Fact]
    public async Task Worker_without_a_command_matches_by_basename()
    {
        Movie("h264");
        Up.Get(Api + "/workers/status", """{"workers_status":[{"idle":false,"current_file":"X.mkv","current_command":"","subprocess":{"percent":"7"}}]}""");
        Up.Json(HttpMethod.Post, Api + "/pending/tasks", """{"results":[]}""");
        Up.Json(HttpMethod.Post, Api + "/history/tasks", """{"results":[]}""");
        var b = await Body(await Status("mov1"));
        Assert.Equal("transcoding", b.GetProperty("status").GetString());
        Assert.Equal(7, b.GetProperty("progress").GetInt32());
    }

    [Fact]
    public async Task Movie_in_the_queue_is_queued()
    {
        Movie("h264");
        Idle(pending: """[{"abspath":"/library/Movies/Other (2019)/X.mkv"},{"abspath":"/library/Movies/X (2020)/X.mkv"}]""");
        Assert.Equal("queued", (await Body(await Status("mov1"))).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Same_basename_in_another_folder_is_not_a_match()
    {
        Movie("h264");
        Idle(pending: """[{"abspath":"/library/Movies/Other (2019)/X.mkv"}]""");
        Assert.Equal("pending", (await Body(await Status("mov1"))).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Movie_whose_latest_history_entry_failed_is_failed()
    {
        Movie("h264");
        Idle(history: """
            [{"task_label":"X.mkv","task_success":true,"finish_time":100},
             {"task_label":"X.mkv","task_success":false,"finish_time":200},
             {"task_label":"Y.mkv","task_success":false,"finish_time":300}]
            """);
        Assert.Equal("failed", (await Body(await Status("mov1"))).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Failed_then_succeeded_is_pending_not_failed()
    {
        Movie("h264");
        Idle(history: """[{"task_label":"X.mkv","task_success":false,"finish_time":100},{"task_label":"X.mkv","task_success":true,"finish_time":200}]""");
        Assert.Equal("pending", (await Body(await Status("mov1"))).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Untouched_movie_is_pending()
    {
        Movie("h264");
        Idle();
        var b = await Body(await Status("mov1"));
        Assert.Equal("pending", b.GetProperty("status").GetString());
        Assert.Equal(0, b.GetProperty("done").GetInt32());
    }

    [Fact]
    public async Task Series_aggregates_its_episodes()
    {
        Up.Get(Jf + "/Items?ids=ser1&fields=Path,MediaStreams", """{"Items":[{"Id":"ser1","Type":"Series","Path":"/media/tv/Show"}]}""");
        Up.Get(Jf + "/Items?parentId=ser1&recursive=true&includeItemTypes=Episode&fields=Path,MediaStreams", $$"""
            {"Items":[
              {"Id":"e1","Type":"Episode","Path":"/media/tv/Show/Season 1/S01E01.mkv","MediaStreams":{{Streams("hevc")}}},
              {"Id":"e2","Type":"Episode","Path":"/media/tv/Show/Season 1/S01E02.mkv","MediaStreams":{{Streams("h264")}}},
              {"Id":"e3","Type":"Episode","MediaStreams":[]}]}
            """);
        Up.Get(Api + "/workers/status", """{"workers_status":[{"idle":false,"current_file":"S01E02.mkv","current_command":"ffmpeg -i '/library/TV/Show/Season 1/S01E02.mkv' x","subprocess":{"percent":"55"}}]}""");
        Up.Json(HttpMethod.Post, Api + "/pending/tasks", """{"results":[]}""");
        Up.Json(HttpMethod.Post, Api + "/history/tasks", """{"results":[]}""");

        var b = await Body(await Status("ser1"));
        Assert.Equal("transcoding", b.GetProperty("status").GetString());
        Assert.Equal(55, b.GetProperty("progress").GetInt32());
        Assert.Equal(1, b.GetProperty("done").GetInt32());
        Assert.Equal(2, b.GetProperty("total").GetInt32());
        var eps = b.GetProperty("episodes").EnumerateArray().ToList();
        Assert.Equal(["e1", "e2"], eps.Select(e => e.GetProperty("id").GetString()));
        Assert.Equal(["done", "transcoding"], eps.Select(e => e.GetProperty("status").GetString()));
        Assert.Equal(55, eps[1].GetProperty("progress").GetInt32());
    }

    [Fact]
    public async Task Unmanic_down_keeps_done_and_everything_else_pending()
    {
        Up.Get(Jf + "/Items?ids=ser1&fields=Path,MediaStreams", """{"Items":[{"Id":"ser1","Type":"Series"}]}""");
        Up.Get(Jf + "/Items?parentId=ser1&recursive=true&includeItemTypes=Episode&fields=Path,MediaStreams", $$"""
            {"Items":[
              {"Id":"e1","Type":"Episode","Path":"/media/tv/Show/Season 1/S01E01.mkv","MediaStreams":{{Streams("hevc")}}},
              {"Id":"e2","Type":"Episode","Path":"/media/tv/Show/Season 1/S01E02.mkv","MediaStreams":{{Streams("h264")}}}]}
            """);
        Up.Status(HttpMethod.Get, Api + "/workers/status", HttpStatusCode.InternalServerError);

        var res = await Status("ser1");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var b = await Body(res);
        Assert.Equal("pending", b.GetProperty("status").GetString());
        Assert.Equal(1, b.GetProperty("done").GetInt32());
        Assert.Equal(["done", "pending"], b.GetProperty("episodes").EnumerateArray().Select(e => e.GetProperty("status").GetString()));

        Movie("HEVC");
        Assert.Equal("done", (await Body(await Status("mov1"))).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Unknown_item_is_404()
    {
        Up.Get(Jf + "/Items?ids=nope&fields=Path,MediaStreams", """{"Items":[]}""");
        Assert.Equal(HttpStatusCode.NotFound, (await Status("nope")).StatusCode);
    }

    [Theory]
    [InlineData("/library/TV/Show/Season 1/a.mkv", 3, "Show/Season 1/a.mkv")]
    [InlineData("C:\\media\\Movies\\X\\a.mkv", 2, "X/a.mkv")]
    [InlineData("a.mkv", 3, "a.mkv")]
    public void Tail_keeps_the_last_segments(string path, int n, string expected) =>
        Assert.Equal(expected, TranscodeService.Tail(path, n));
}
