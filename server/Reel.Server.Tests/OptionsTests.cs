using Microsoft.Extensions.Configuration;
using Reel.Server;

namespace Reel.Server.Tests;

public class OptionsTests
{
    private static ReelOptions From(params (string Key, string? Value)[] values) =>
        ReelOptions.From(new ConfigurationBuilder()
            .AddInMemoryCollection(values.Select(v => new KeyValuePair<string, string?>(v.Key, v.Value)))
            .Build());

    [Fact]
    public void Full_url_is_used_for_both_when_no_internal_url()
    {
        var o = From(("JELLYFIN_URL", "http://192.168.1.10:8096/"));
        Assert.Equal("http://192.168.1.10:8096", o.JellyfinUrl);
        Assert.Equal("http://192.168.1.10:8096", o.JellyfinInternalUrl);
    }

    [Fact]
    public void Port_only_url_is_kept_for_clients_and_needs_an_internal_url()
    {
        var o = From(("JELLYFIN_URL", ":8096"), ("JELLYFIN_INTERNAL_URL", "http://jellyfin:8096"));
        Assert.Equal(":8096", o.JellyfinUrl);
        Assert.Equal("http://jellyfin:8096", o.JellyfinInternalUrl);

        var e = Assert.Throws<InvalidOperationException>(() => From(("JELLYFIN_URL", ":8096")));
        Assert.Contains("JELLYFIN_INTERNAL_URL", e.Message);
    }

    [Theory]
    [InlineData(":")]
    [InlineData(":abc")]
    [InlineData(":70000")]
    public void Bad_port_only_url_is_rejected(string url) =>
        Assert.Throws<InvalidOperationException>(() => From(("JELLYFIN_URL", url), ("JELLYFIN_INTERNAL_URL", "http://jellyfin:8096")));

    [Fact]
    public void Missing_url_is_rejected() =>
        Assert.Throws<InvalidOperationException>(() => From(("JELLYFIN_URL", "")));
}
