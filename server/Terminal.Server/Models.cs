using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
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

public sealed record CapabilitiesResponse(bool Delete, bool Trailers, bool Recaps, bool AutoRemove, bool IsAdmin, bool Request, bool Trending, bool Transcode, bool Letterboxd);

/// <summary>Global settings. Also the GET/PUT /api/settings shape.</summary>
public sealed record TerminalSettings(bool AutoRemoveEnabled, int AutoRemoveDays, string? OwnerUserId, string TrailerQuality,
    int? MovieProfileId = null, string? MovieRootFolder = null, int? SeriesProfileId = null, string? SeriesRootFolder = null,
    string SeriesMonitor = "all")
{
    public static readonly TerminalSettings Default = new(false, 7, null, "1080");

    public const int MaxStreamingServices = 50;

    /// <summary>
    /// TMDB provider ids of the household's streaming services (Settings, admin). Titles on one of them are flagged
    /// (streamingOn) and left out of the Letterboxd auto-download feed. Empty by default: `[]` is the shared empty array,
    /// so default settings stay equal as records.
    /// </summary>
    public IReadOnlyList<int> StreamingServices { get; init; } = [];
}

public sealed record HiddenEntry(string ItemId, string HiddenAt);
public sealed record DeleteResponse(int Deleted, string Message);
public sealed record LibraryScanResponse(bool Running, int? Progress);
public sealed record TranscodeEpisode(string Id, string Status, int? Progress);
public sealed record TranscodeResponse(string Status, int? Progress, int Done, int Total, List<TranscodeEpisode> Episodes);
public sealed record PendingRemoval(string ItemId, string Title, string Kind, string WatchedAt, string RemoveAt, bool Kept);
public sealed record RemovalLogEntry(string ItemId, string Title, string Kind, string RemovedAt, string Reason, string By);
public sealed record TrailerRef(string Name, string YoutubeId);
public sealed record TrailersResponse(int Local, List<TrailerRef> Remote);
public sealed record RecapVideo(string YoutubeId, string Title, string Channel, int DurationSec);

/// <summary>
/// A movie or series on the Search screen. Kind movie|series; State available|downloading|none. Progress is set while
/// Radarr/Sonarr is working on it (null for none/available, except on the downloads list, see <see cref="ProgressMap.Downloads"/>).
/// </summary>
public sealed record DiscoverItem(string Kind, string Title, int? Year, string? Overview, string? PosterUrl, int? TmdbId, int? TvdbId, string State,
    DownloadProgress? Progress = null, bool Anime = false, List<WatchProvider>? Providers = null)
{
    /// <summary>Names of the household's streaming services (setting streamingServices) that carry the title; empty when none or unknown.</summary>
    public IReadOnlyList<string> StreamingOn { get; init; } = [];
    /// <summary>Letterboxd average (0-5) from the rating cache; null when unknown or not resolved yet.</summary>
    public double? LetterboxdRating { get; init; }
    /// <summary>TMDB vote average (0-10, one decimal): from the list/Arr data at hand, else the cached title info; null when unknown.</summary>
    public double? TmdbRating { get; init; }
}

/// <summary>
/// A streaming service a title is on in Argentina. Id is TMDB's provider_id; Kind stream (subscription) | free | ads;
/// LogoUrl is a TMDB image or null.
/// </summary>
public sealed record WatchProvider(int Id, string Name, string? LogoUrl, string Kind);

/// <summary>A service of TMDB's Argentine provider catalogue (GET /api/streaming/services).</summary>
public sealed record StreamingService(int Id, string Name, string? LogoUrl);

/// <summary>POST /api/titles/lookup item: kind movie|series and the TMDB id.</summary>
public sealed record TitleKey(string? Kind, int? TmdbId);
public sealed record TitleLookupBody(List<TitleKey>? Items);
/// <summary>Cache-first answer for one title: a null rating or an empty streamingOn may fill in on a later call.</summary>
public sealed record TitleLookupItem(string Kind, int TmdbId, double? LetterboxdRating, IReadOnlyList<string> StreamingOn,
    double? TmdbRating = null);
/// <summary>
/// GET /api/titles/{kind}/{tmdbId}: the library detail page's extras (also read by the player at start). TmdbRating 0-10,
/// LetterboxdRating 0-5, OriginalLanguage TMDB's original_language (ISO 639-1, e.g. "ja"), null when unknown.
/// </summary>
public sealed record TitleInfo(List<WatchProvider>? Providers, double? TmdbRating, double? LetterboxdRating, string? LetterboxdUri,
    IReadOnlyList<string> StreamingOn, string? OriginalLanguage);

/// <summary>
/// Where Radarr/Sonarr is with a title. Status searching|waiting|queued|downloading|importing|stalled|failed;
/// Percent 0-100 (one decimal); Episodes = series episodes in the queue.
/// </summary>
public sealed record DownloadProgress(string Status, double? Percent, long? EtaSeconds, long? SizeBytes, long? LeftBytes, string? Message, int? Episodes);

public sealed record CastMember(string Name, string? Character, string? PhotoUrl);

/// <summary>The detail page of a title that is not (necessarily) in the library: DiscoverItem fields plus metadata.</summary>
public sealed record DiscoverDetail(string Kind, string Title, int? Year, string? Overview, string? PosterUrl, int? TmdbId, int? TvdbId, string State,
    DownloadProgress? Progress, bool Anime, string? BackdropUrl, List<string> Genres, int? RuntimeMinutes, double? Rating, string? Certification,
    string? Network, string? Studio, int? SeasonCount, string? Status, string? ReleaseDate, List<CastMember> Cast, List<TrailerRef> Trailers,
    List<SeasonInfo>? Seasons = null, List<WatchProvider>? Providers = null)
{
    /// <summary>See <see cref="DiscoverItem.StreamingOn"/>.</summary>
    public IReadOnlyList<string> StreamingOn { get; init; } = [];
    /// <summary>Letterboxd average 0-5, null when unknown.</summary>
    public double? LetterboxdRating { get; init; }
    /// <summary>TMDB's own vote_average (0-10, one decimal); Rating prefers the Arr app's.</summary>
    public double? TmdbRating { get; init; }
}

/// <summary>A regular season (never 0, specials) a series add can monitor. Episodes and Name come from TMDB when known.</summary>
public sealed record SeasonInfo(int Number, int? Episodes, string? Name);

public sealed record CancelResponse(string Title, string Message);
public sealed record DiscoverResponse(List<DiscoverItem> Items);
/// <summary>Monitor (series only): all|first|latest|pick; Seasons only with pick. No Monitor = the saved SeriesMonitor.</summary>
public sealed record RequestBody(string? Kind, int? TmdbId, int? TvdbId, string? Monitor = null, List<int>? Seasons = null);

/// <summary>PUT /api/discover/dismissed. Reason watched|not_interested.</summary>
public sealed record DismissBody(string? Kind, int? TmdbId, string? Reason, string? Title, int? Year, string? PosterUrl, bool? Anime);
/// <summary>A title the user took out of the trending rows. At is ISO UTC.</summary>
public sealed record DismissedEntry(string Kind, int TmdbId, string Reason, string Title, int? Year, string? PosterUrl, bool Anime, string At);
public sealed record RequestResponse(string Title, string State, string Message);
public sealed record ProfileOption(int Id, string Name);
public sealed record RootOption(string Path);
public sealed record ArrOptions(List<ProfileOption> Profiles, List<RootOption> Roots);
public sealed record RequestDefaults(int? MovieProfileId, string? MovieRootFolder, int? SeriesProfileId, string? SeriesRootFolder);
public sealed record RequestOptionsResponse(ArrOptions? Movie, ArrOptions? Series, RequestDefaults Defaults);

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
[JsonSerializable(typeof(LibraryScanResponse))]
[JsonSerializable(typeof(TranscodeResponse))]
[JsonSerializable(typeof(List<PendingRemoval>))]
[JsonSerializable(typeof(List<RemovalLogEntry>))]
[JsonSerializable(typeof(TrailersResponse))]
[JsonSerializable(typeof(List<RecapVideo>))]
[JsonSerializable(typeof(DiscoverResponse))]
[JsonSerializable(typeof(RequestBody))]
[JsonSerializable(typeof(RequestResponse))]
[JsonSerializable(typeof(RequestOptionsResponse))]
[JsonSerializable(typeof(DownloadProgress))]
[JsonSerializable(typeof(CastMember))]
[JsonSerializable(typeof(List<CastMember>))]
[JsonSerializable(typeof(List<TrailerRef>))]
[JsonSerializable(typeof(List<DiscoverItem>))]
[JsonSerializable(typeof(DiscoverDetail))]
[JsonSerializable(typeof(WatchProvider))]
[JsonSerializable(typeof(List<WatchProvider>))]
[JsonSerializable(typeof(CancelResponse))]
[JsonSerializable(typeof(SeasonInfo))]
[JsonSerializable(typeof(List<SeasonInfo>))]
[JsonSerializable(typeof(DismissBody))]
[JsonSerializable(typeof(List<DismissedEntry>))]
[JsonSerializable(typeof(List<StreamingService>))]
[JsonSerializable(typeof(TitleLookupBody))]
[JsonSerializable(typeof(List<TitleLookupItem>))]
[JsonSerializable(typeof(TitleInfo))]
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
    /// <summary>Jellyfin's own path (its container view): the folder of a series, the file of a movie or episode.</summary>
    public string? Path { get; set; }
    public JfUserData? UserData { get; set; }
    public List<JfTrailer>? RemoteTrailers { get; set; }
    public int? LocalTrailerCount { get; set; }
    public List<JfMediaStream>? MediaStreams { get; set; }
    // Letterboxd matching and the played-date guard (Letterboxd.cs).
    public string? OriginalTitle { get; set; }
    public int? ProductionYear { get; set; }
    public DateTimeOffset? DateCreated { get; set; }

    /// <summary>Provider id by name (Tmdb, Imdb, Tvdb), ignoring case; null when missing or empty.</summary>
    public string? Provider(string name)
    {
        if (ProviderIds is null) return null;
        foreach (var (k, v) in ProviderIds)
            if (string.Equals(k, name, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(v)) return v.Trim();
        return null;
    }
}

public sealed class JfMediaStream
{
    public string? Type { get; set; }
    public string? Codec { get; set; }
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

public sealed class JfTask
{
    public string? Key { get; set; }
    public string? State { get; set; }
    public double? CurrentProgressPercentage { get; set; }
}

public sealed class UnmanicWorkersResponse
{
    [JsonPropertyName("workers_status")] public List<UnmanicWorker>? WorkersStatus { get; set; }
}

public sealed class UnmanicWorker
{
    public bool Idle { get; set; }
    [JsonPropertyName("current_file")] public string? CurrentFile { get; set; }
    [JsonPropertyName("current_command")] public string? CurrentCommand { get; set; }
    public UnmanicSubprocess? Subprocess { get; set; }
}

public sealed class UnmanicSubprocess
{
    /// <summary>Unmanic sends it as a string ("42"); the upstream options read both.</summary>
    public double? Percent { get; set; }
}

/// <summary>Unmanic pending and history task lists (only the fields Terminal reads).</summary>
public sealed class UnmanicTasksResponse
{
    public List<UnmanicTask>? Results { get; set; }
}

public sealed class UnmanicTask
{
    public string? Abspath { get; set; }
    [JsonPropertyName("task_label")] public string? TaskLabel { get; set; }
    [JsonPropertyName("task_success")] public bool? TaskSuccess { get; set; }
    [JsonPropertyName("finish_time")] public double? FinishTime { get; set; }
}

public sealed class RadarrMovie
{
    public int Id { get; set; }
    public string? Title { get; set; }
    public int TmdbId { get; set; }
    public string? ImdbId { get; set; }
    public bool HasFile { get; set; }
    public RadarrMovieFile? MovieFile { get; set; }
}

public sealed class RadarrMovieFile
{
    public string? Path { get; set; }
}

public sealed class SonarrSeries
{
    public int Id { get; set; }
    public string? Title { get; set; }
    public int TvdbId { get; set; }
    public int TmdbId { get; set; }
    public string? ImdbId { get; set; }
    /// <summary>The series folder as Sonarr sees it (its own container path).</summary>
    public string? Path { get; set; }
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

/// <summary>A Radarr movie or Sonarr series from a lookup or the library list. Only what Search shows.</summary>
public sealed class ArrMedia
{
    public int Id { get; set; }
    public string? Title { get; set; }
    public int Year { get; set; }
    public string? Overview { get; set; }
    public int TmdbId { get; set; }
    public int TvdbId { get; set; }
    public bool HasFile { get; set; }
    public string? RemotePoster { get; set; }
    public List<ArrImage>? Images { get; set; }
    public ArrStatistics? Statistics { get; set; }
    public bool? Monitored { get; set; }
    public DateTimeOffset? Added { get; set; }
    /// <summary>Radarr: released enough to grab under its minimum availability.</summary>
    public bool? IsAvailable { get; set; }
    public DateTimeOffset? InCinemas { get; set; }
    public DateTimeOffset? DigitalRelease { get; set; }
    public DateTimeOffset? PhysicalRelease { get; set; }
    public List<string>? Genres { get; set; }
    public ArrLanguage? OriginalLanguage { get; set; }
    /// <summary>Sonarr: standard, daily or anime.</summary>
    public string? SeriesType { get; set; }
    /// <summary>Radarr: ratings.tmdb.value (0-10). Sonarr: ratings.value (0-10).</summary>
    public ArrRatings? Ratings { get; set; }
}

public sealed class ArrRatings
{
    public double? Value { get; set; }
    public ArrRating? Tmdb { get; set; }
}

public sealed class ArrRating
{
    public double? Value { get; set; }
}

public sealed class ArrLanguage
{
    public string? Name { get; set; }
}

public sealed class ArrQueuePage
{
    public List<ArrQueueRecord> Records { get; set; } = [];
}

/// <summary>A Radarr/Sonarr /api/v3/queue record. Sonarr has one record per episode, sharing the download's size.</summary>
public sealed class ArrQueueRecord
{
    public int Id { get; set; }
    public int? MovieId { get; set; }
    public int? SeriesId { get; set; }
    public int? EpisodeId { get; set; }
    public string? Status { get; set; }
    public string? TrackedDownloadStatus { get; set; }
    public string? TrackedDownloadState { get; set; }
    public double? Size { get; set; }
    public double? Sizeleft { get; set; }
    public string? Timeleft { get; set; }
    public string? ErrorMessage { get; set; }
    public List<ArrStatusMessage>? StatusMessages { get; set; }
    public string? DownloadId { get; set; }
    public string? DownloadClient { get; set; }
}

public sealed class ArrStatusMessage
{
    public string? Title { get; set; }
    public List<string>? Messages { get; set; }
}

public sealed class ArrImage
{
    public string? CoverType { get; set; }
    public string? RemoteUrl { get; set; }
}

public sealed class ArrStatistics
{
    public int EpisodeFileCount { get; set; }
}

public sealed class ArrQualityProfile
{
    public int Id { get; set; }
    public string? Name { get; set; }
}

public sealed class ArrRootFolder
{
    public string? Path { get; set; }
}

public sealed class TmdbPage
{
    public List<TmdbItem> Results { get; set; } = [];
}

public sealed class TmdbItem
{
    public int Id { get; set; }
    public string? Title { get; set; }
    public string? Name { get; set; }
    public string? Overview { get; set; }
    [JsonPropertyName("poster_path")] public string? PosterPath { get; set; }
    [JsonPropertyName("release_date")] public string? ReleaseDate { get; set; }
    [JsonPropertyName("first_air_date")] public string? FirstAirDate { get; set; }
    [JsonPropertyName("genre_ids")] public List<int>? GenreIds { get; set; }
    [JsonPropertyName("original_language")] public string? OriginalLanguage { get; set; }
    [JsonPropertyName("origin_country")] public List<string>? OriginCountry { get; set; }
    [JsonPropertyName("vote_average")] public double? VoteAverage { get; set; }
}

public sealed class TmdbExternalIds
{
    [JsonPropertyName("tvdb_id")] public int? TvdbId { get; set; }
}

/// <summary>TMDB /find/{external_id} result.</summary>
public sealed class TmdbFind
{
    [JsonPropertyName("movie_results")] public List<TmdbItem> MovieResults { get; set; } = [];
    [JsonPropertyName("tv_results")] public List<TmdbItem> TvResults { get; set; } = [];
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
[JsonSerializable(typeof(List<JfTask>))]
[JsonSerializable(typeof(UnmanicWorkersResponse))]
[JsonSerializable(typeof(UnmanicTasksResponse))]
[JsonSerializable(typeof(List<RadarrMovie>))]
[JsonSerializable(typeof(List<SonarrSeries>))]
[JsonSerializable(typeof(List<SonarrEpisode>))]
[JsonSerializable(typeof(EpisodeMonitorBody))]
[JsonSerializable(typeof(List<YtSearchResult>))]
[JsonSerializable(typeof(List<ArrMedia>))]
[JsonSerializable(typeof(ArrMedia))]
[JsonSerializable(typeof(ArrQueuePage))]
[JsonSerializable(typeof(List<ArrQueueRecord>))]
[JsonSerializable(typeof(List<ArrQualityProfile>))]
[JsonSerializable(typeof(List<ArrRootFolder>))]
[JsonSerializable(typeof(TmdbPage))]
[JsonSerializable(typeof(TmdbExternalIds))]
[JsonSerializable(typeof(TmdbFind))]
[JsonSerializable(typeof(JsonNode))]
internal sealed partial class UpstreamJson : JsonSerializerContext;
