using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Terminal.Server;

namespace Terminal.Server.Tests;

public class RemoteLogLogicTests
{
    private static LogBody Body(string? device, params LogEntryIn[] entries) => new(device, [.. entries]);

    [Fact]
    public void Clean_replaces_control_characters_and_caps_length()
    {
        Assert.Equal("a b c", RemoteLog.Clean("a\nb\u0007c", 100));
        Assert.Equal("", RemoteLog.Clean(null, 10));
        var cut = RemoteLog.Clean(new string('x', 5000), RemoteLog.MaxMsg);
        Assert.Equal(RemoteLog.MaxMsg, cut.Length);
        Assert.EndsWith("…", cut);
    }

    [Theory]
    [InlineData("Samsung TV UN55AU7000", "Samsung_TV_UN55AU7000")]
    [InlineData("", "unknown")]
    [InlineData(null, "unknown")]
    [InlineData("tv\n; rm -rf", "tv___rm_-rf")]
    public void CleanDevice_is_grep_friendly(string? input, string expected) => Assert.Equal(expected, RemoteLog.CleanDevice(input));

    [Fact]
    public void Tags_and_levels_are_normalised()
    {
        Assert.Equal("subs", RemoteLog.CleanTag("Subs!"));
        Assert.Equal("app", RemoteLog.CleanTag("***"));
        Assert.Equal(RemoteLog.MaxTag, RemoteLog.CleanTag(new string('a', 100)).Length);
        Assert.Equal("error", RemoteLog.CleanLevel("error"));
        Assert.Equal("info", RemoteLog.CleanLevel("fatal"));
        Assert.Equal("info", RemoteLog.CleanLevel(null));
    }

    [Fact]
    public void Validate_rejects_missing_or_oversized_bodies()
    {
        Assert.NotNull(RemoteLog.Validate(null));
        Assert.NotNull(RemoteLog.Validate(new LogBody("tv", null)));
        Assert.NotNull(RemoteLog.Validate(Body("tv", new LogEntryIn(1, "info", "x", null))));
        var many = Enumerable.Range(0, RemoteLog.MaxEntriesPerPost + 1).Select(i => new LogEntryIn(i, "info", "x", "m")).ToArray();
        Assert.NotNull(RemoteLog.Validate(Body("tv", many)));
        Assert.Null(RemoteLog.Validate(Body("tv", new LogEntryIn(1, "info", "subs", "ok"))));
    }

    [Fact]
    public void Add_prints_tvlog_lines_and_keeps_a_ring_of_500()
    {
        var output = new StringWriter();
        var log = new RemoteLog(output);
        log.Add("u1", Body("Samsung TV", new LogEntryIn(42, "warn", "subs", "0 cues\nreally")));
        Assert.Equal("tvlog Samsung_TV warn subs: 0 cues really" + Environment.NewLine, output.ToString());

        for (var i = 0; i < 12; i++)
            log.Add("u" + i, Body("tv", Enumerable.Range(0, 50).Select(j => new LogEntryIn(j, "info", "t", "m" + j)).ToArray()));
        var all = log.Snapshot();
        Assert.Equal(RemoteLog.Capacity, all.Count);
        Assert.Equal("m49", all[^1].Msg);
    }

    [Fact]
    public void Add_caps_entries_per_user_per_minute()
    {
        var output = new StringWriter();
        var now = new DateTimeOffset(2026, 11, 22, 4, 0, 0, TimeSpan.Zero);
        var log = new RemoteLog(output, () => now);
        var batch = Body("tv", Enumerable.Range(0, 50).Select(j => new LogEntryIn(j, "info", "t", "m")).ToArray());
        var taken = 0;
        for (var i = 0; i < 7; i++) taken += log.Add("u1", batch);
        Assert.Equal(RemoteLog.PerUserPerMinute, taken);
        Assert.Single(log.Snapshot(), l => l.Tag == "rlog" && l.Level == "warn");
        Assert.Equal(50, log.Add("u2", batch)); // other users are not affected
        now = now.AddMinutes(1);
        Assert.Equal(50, log.Add("u1", batch)); // a new minute starts over
    }
}

public class RemoteLogApiTests : IDisposable
{
    private sealed class App : TerminalApp
    {
        public StringWriter Output { get; } = new();
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.ConfigureServices(s =>
            {
                s.RemoveAll<RemoteLog>();
                s.AddSingleton(new RemoteLog(Output));
            });
        }
    }

    private readonly App _app = new();
    public void Dispose() => _app.Dispose();

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");

    [Fact]
    public async Task Post_needs_a_token()
    {
        var res = await _app.As(null).PostAsync("/api/log", Json("{\"device\":\"tv\",\"entries\":[]}"));
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task Post_writes_tvlog_lines_and_admins_can_read_them_back()
    {
        var res = await _app.As("tok-alice").PostAsync("/api/log", Json(
            "{\"device\":\"Samsung TV UN55AU7000\",\"entries\":[{\"t\":1,\"level\":\"info\",\"tag\":\"subs\",\"msg\":\"445 cues, first at 13s\"}," +
            "{\"t\":2,\"level\":\"error\",\"tag\":\"avplay\",\"msg\":\"onerror PLAYER_ERROR_CONNECTION_FAILED\"}]}"));
        Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        var text = _app.Output.ToString();
        Assert.Contains("tvlog Samsung_TV_UN55AU7000 info subs: 445 cues, first at 13s", text);
        Assert.Contains("tvlog Samsung_TV_UN55AU7000 error avplay: onerror PLAYER_ERROR_CONNECTION_FAILED", text);

        Assert.Equal(HttpStatusCode.Forbidden, (await _app.As("tok-alice").GetAsync("/api/log")).StatusCode);
        var got = await _app.As("tok-admin").GetAsync("/api/log");
        Assert.Equal(HttpStatusCode.OK, got.StatusCode);
        var entries = JsonDocument.Parse(await got.Content.ReadAsStringAsync()).RootElement.GetProperty("entries");
        Assert.Equal(2, entries.GetArrayLength());
        Assert.Equal("alice", entries[0].GetProperty("user").GetString());
        Assert.Equal("subs", entries[0].GetProperty("tag").GetString());
        Assert.Equal(1, entries[0].GetProperty("t").GetInt64());
    }

    [Theory]
    [InlineData("not json")]
    [InlineData("{\"device\":\"tv\"}")]
    [InlineData("{\"device\":\"tv\",\"entries\":[{\"level\":\"info\"}]}")]
    public async Task Post_rejects_bad_bodies(string body)
    {
        var res = await _app.As("tok-alice").PostAsync("/api/log", Json(body));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task Post_rejects_bodies_over_64_KB()
    {
        var big = "{\"device\":\"tv\",\"entries\":[{\"msg\":\"" + new string('x', RemoteLog.MaxBodyBytes) + "\"}]}";
        var res = await _app.As("tok-alice").PostAsync("/api/log", Json(big));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, res.StatusCode);
        Assert.Equal("", _app.Output.ToString());
    }
}
