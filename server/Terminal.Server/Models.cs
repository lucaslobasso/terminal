using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Terminal.Server;

/// <summary>`Reel` repeats `Terminal` for clients from before the rename (when the app was called Reel).</summary>
public sealed record ConfigResponse(bool Terminal, bool Reel, string Version, string JellyfinUrl);
public sealed record HealthResponse(bool Ok);
public sealed record ErrorResponse(string Error);

public sealed record Mark(int A, int B);
public sealed record SkipSet(Mark? Intro, Mark? Credits);
public sealed record SkipResponse(SkipSet Season, SkipSet Item);
// Nullable members so a missing field is a 400 instead of a silent 0.
public sealed record MarkBody(long? A, long? B);

public sealed record LibraryPref(string Audio, string Subtitles);
public sealed record PrefsResponse(Dictionary<string, LibraryPref> Libraries);
public sealed record PrefBody(string? Audio, string? Subtitles);

public sealed record CapabilitiesResponse(bool Delete, bool Trailers, bool Recaps, bool AutoRemove, bool IsAdmin);

/// <summary>Global settings. Also the GET/PUT /api/settings shape.</summary>
public sealed record TerminalSettings(bool AutoRemoveEnabled, int AutoRemoveDays, string? OwnerUserId, string TrailerQuality)
{
    public static readonly TerminalSettings Default = new(false, 7, null, "720");
}

public sealed record HiddenEntry(string ItemId, string HiddenAt);
public sealed record DeleteResponse(int Deleted, string Message);
public sealed record PendingRemoval(string ItemId, string Title, string Kind, string WatchedAt, string RemoveAt, bool Kept);
public sealed record RemovalLogEntry(string ItemId, string Title, string Kind, string RemovedAt, string Reason, string By);
public sealed record TrailerRef(string Name, string YoutubeId);
public sealed record TrailersResponse(int Local, List<TrailerRef> Remote);
public sealed record RecapVideo(string YoutubeId, string Title, string Channel, int DurationSec);

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(ConfigResponse))]
[JsonSerializable(typeof(HealthResponse))]
[JsonSerializable(typeof(ErrorResponse))]
[JsonSerializable(typeof(SkipResponse))]
[JsonSerializable(typeof(MarkBody))]
[JsonSerializable(typeof(PrefsResponse))]
[JsonSerializable(typeof(PrefBody))]
[JsonSerializable(typeof(CapabilitiesResponse))]
[JsonSerializable(typeof(TerminalSettings))]
[JsonSerializable(typeof(JsonElement))]
[JsonSerializable(typeof(List<HiddenEntry>))]
[JsonSerializable(typeof(List<string>))]
[JsonSerializable(typeof(DeleteResponse))]
[JsonSerializable(typeof(List<PendingRemoval>))]
[JsonSerializable(typeof(List<RemovalLogEntry>))]
[JsonSerializable(typeof(TrailersResponse))]
[JsonSerializable(typeof(List<RecapVideo>))]
internal sealed partial class TerminalJson : JsonSerializerContext;

public static class Iso
{
    /// <summary>UTC, second precision, e.g. 2026-11-20T10:00:00Z.</summary>
    public static string Format(DateTimeOffset t) =>
        t.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
}

// ---- Upstream shapes (Jellyfin, Radarr, Sonarr, yt-resolver). Only the fields Terminal reads. ----

public sealed class JfUserData
{
    public bool Played { get; set; }
    public DateTimeOffset? LastPlayedDate { get; set; }
    public long PlaybackPositionTicks { get; set; }
}

public sealed class JfTrailer
{
    public string? Url { get; set; }
    public string? Name { get; set; }
}

public sealed class JfItem
{
    public string Id { get; set; } = "";
    public string? Name { get; set; }
    public string? Type { get; set; }
    public string? SeriesName { get; set; }
    public string? SeriesId { get; set; }
    public string? SeasonId { get; set; }
    public string? ParentId { get; set; }
    public int? IndexNumber { get; set; }
    public int? IndexNumberEnd { get; set; }
    public int? ParentIndexNumber { get; set; }
    public Dictionary<string, string?>? ProviderIds { get; set; }
    public JfUserData? UserData { get; set; }
    public List<JfTrailer>? RemoteTrailers { get; set; }
    public int? LocalTrailerCount { get; set; }

    /// <summary>Provider id by name (Tmdb, Imdb, Tvdb), ignoring case; null when missing or empty.</summary>
    public string? Provider(string name)
    {
        if (ProviderIds is null) return null;
        foreach (var (k, v) in ProviderIds)
            if (string.Equals(k, name, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(v)) return v.Trim();
        return null;
    }
}

public sealed class JfItemsResult
{
    public List<JfItem> Items { get; set; } = [];
}

public sealed class JfUser
{
    public string Id { get; set; } = "";
    public string? Name { get; set; }
}

public sealed class RadarrMovie
{
    public int Id { get; set; }
    public string? Title { get; set; }
    public int TmdbId { get; set; }
    public string? ImdbId { get; set; }
    public bool HasFile { get; set; }
}

public sealed class SonarrSeries
{
    public int Id { get; set; }
    public string? Title { get; set; }
    public int TvdbId { get; set; }
    public string? ImdbId { get; set; }
}

public sealed class SonarrEpisode
{
    public int Id { get; set; }
    public int SeasonNumber { get; set; }
    public int EpisodeNumber { get; set; }
    public int EpisodeFileId { get; set; }
    public bool HasFile { get; set; }
    public bool Monitored { get; set; }
}

public sealed record EpisodeMonitorBody(List<int> EpisodeIds, bool Monitored);

public sealed class YtSearchResult
{
    public string? Id { get; set; }
    public string? Title { get; set; }
    public string? Channel { get; set; }
    public double? DurationSec { get; set; }
}

// Jellyfin answers PascalCase, the *arr apps camelCase: read case-insensitively, write camelCase.
[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true,
    NumberHandling = JsonNumberHandling.AllowReadingFromString)]
[JsonSerializable(typeof(JfItem))]
[JsonSerializable(typeof(JfItemsResult))]
[JsonSerializable(typeof(List<JfItem>))]
[JsonSerializable(typeof(List<JfUser>))]
[JsonSerializable(typeof(List<RadarrMovie>))]
[JsonSerializable(typeof(List<SonarrSeries>))]
[JsonSerializable(typeof(List<SonarrEpisode>))]
[JsonSerializable(typeof(EpisodeMonitorBody))]
[JsonSerializable(typeof(List<YtSearchResult>))]
internal sealed partial class UpstreamJson : JsonSerializerContext;
