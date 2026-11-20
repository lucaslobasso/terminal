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

    [Fact]
    public void Optional_features_are_off_by_default()
    {
        var o = From(("JELLYFIN_URL", "http://jf:8096"));
        Assert.False(o.CanDelete);
        Assert.False(o.CanAutoRemove);
        Assert.False(o.CanYouTube);
    }

    [Fact]
    public void Optional_features_follow_their_variables()
    {
        var o = From(("JELLYFIN_URL", "http://jf:8096"), ("RADARR_URL", "http://radarr:7878/"), ("RADARR_API_KEY", " k1 "),
            ("YT_RESOLVER_URL", "http://yt:8080"), ("JELLYFIN_API_KEY", ""));
        Assert.Equal(new ArrEndpoint("http://radarr:7878", "k1"), o.Radarr);
        Assert.Null(o.Sonarr);
        Assert.True(o.CanDelete);
        Assert.False(o.CanAutoRemove); // needs JELLYFIN_API_KEY too
        Assert.True(o.CanYouTube);
        Assert.Null(o.YtResolverToken);

        o = From(("JELLYFIN_URL", "http://jf:8096"), ("SONARR_URL", "http://sonarr:8989"), ("SONARR_API_KEY", "k2"), ("JELLYFIN_API_KEY", "jk"));
        Assert.True(o.CanAutoRemove);
    }

    [Theory]
    [InlineData("RADARR_URL", "http://radarr:7878")]
    [InlineData("SONARR_API_KEY", "key")]
    public void Arr_url_and_key_must_come_together(string key, string value) =>
        Assert.Throws<InvalidOperationException>(() => From(("JELLYFIN_URL", "http://jf:8096"), (key, value)));

    [Fact]
    public void Non_http_feature_url_is_rejected() =>
        Assert.Throws<InvalidOperationException>(() => From(("JELLYFIN_URL", "http://jf:8096"), ("YT_RESOLVER_URL", "ftp://yt")));
}
