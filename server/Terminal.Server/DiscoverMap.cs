using System.Globalization;
using System.Text.Json.Nodes;

namespace Terminal.Server;

/// <summary>
/// Pure mapping for adding media: Radarr/Sonarr lookups and TMDB trending to <see cref="DiscoverItem"/>,
/// add-default resolution, and the POST bodies sent to Radarr and Sonarr.
/// </summary>
public static class DiscoverMap
{
    public const string TmdbImageBase = "https://image.tmdb.org/t/p/";
    public const string PosterSize = "w342";

    public static string State(bool inArr, bool hasFiles) => !inArr ? "none" : hasFiles ? "available" : "downloading";

    private static int? Positive(int v) => v > 0 ? v : null;
    private static string? Text(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    public static DiscoverItem FromRadarr(ArrMedia m) => new("movie", Text(m.Title) ?? "Untitled", Positive(m.Year), Text(m.Overview),
        PosterUrl(m.Images, m.RemotePoster), Positive(m.TmdbId), null, State(m.Id > 0, m.HasFile), null, IsAnime(m))
    {
        TmdbRating = DetailMap.Rating(m.Ratings?.Tmdb?.Value ?? m.Ratings?.Value),
    };

    public static DiscoverItem FromSonarr(ArrMedia s) => new("series", Text(s.Title) ?? "Untitled", Positive(s.Year), Text(s.Overview),
        PosterUrl(s.Images, s.RemotePoster), Positive(s.TmdbId), Positive(s.TvdbId), State(s.Id > 0, s.Statistics?.EpisodeFileCount > 0), null, IsAnime(s))
    {
        TmdbRating = DetailMap.Rating(s.Ratings?.Value),
    };

    // ---- Anime detection (Movies / Shows / Anime filter on Search) ----

    public const int TmdbAnimationGenre = 16;

    /// <summary>
    /// Anime: a genre named "Anime", or "Animation" from Japan (original language Japanese/"ja", or origin country JP),
    /// or a Sonarr series of type "anime".
    /// </summary>
    public static bool IsAnime(IEnumerable<string>? genres, string? originalLanguage, string? seriesType = null, IEnumerable<string>? originCountry = null)
    {
        if (string.Equals(seriesType?.Trim(), "anime", StringComparison.OrdinalIgnoreCase)) return true;
        var g = (genres ?? []).Where(x => x is not null).Select(x => x.Trim()).ToList();
        if (g.Any(x => x.Equals("Anime", StringComparison.OrdinalIgnoreCase))) return true;
        if (!g.Any(x => x.Equals("Animation", StringComparison.OrdinalIgnoreCase))) return false;
        var lang = originalLanguage?.Trim();
        return string.Equals(lang, "Japanese", StringComparison.OrdinalIgnoreCase) || string.Equals(lang, "ja", StringComparison.OrdinalIgnoreCase)
               || (originCountry ?? []).Any(c => string.Equals(c?.Trim(), "JP", StringComparison.OrdinalIgnoreCase));
    }

    public static bool IsAnime(ArrMedia m) => IsAnime(m.Genres, m.OriginalLanguage?.Name, m.SeriesType);

    /// <summary>A TMDB list entry: genre id 16 is Animation.</summary>
    public static bool IsAnime(TmdbItem t) =>
        IsAnime(t.GenreIds?.Contains(TmdbAnimationGenre) == true ? ["Animation"] : null, t.OriginalLanguage, null, t.OriginCountry);

    /// <summary>A raw Radarr/Sonarr lookup object (genres, originalLanguage.name, seriesType).</summary>
    public static bool IsAnime(JsonObject lookup) =>
        IsAnime((lookup["genres"] as JsonArray)?.Select(Str).Where(x => x is not null).Select(x => x!), Str(lookup["originalLanguage"]?["name"]),
            Str(lookup["seriesType"]));

    /// <summary>A TMDB trending entry; its state comes from the Radarr/Sonarr library, matched by TMDB id.</summary>
    public static DiscoverItem FromTmdb(TmdbItem t, string kind, IEnumerable<ArrMedia> library)
    {
        var movie = kind == "movie";
        var match = t.Id > 0 ? library.FirstOrDefault(m => m.TmdbId == t.Id) : null;
        var hasFiles = match is not null && (movie ? match.HasFile : match.Statistics?.EpisodeFileCount > 0);
        return new DiscoverItem(kind, Text(movie ? t.Title : t.Name) ?? Text(t.Title ?? t.Name) ?? "Untitled",
            Year(movie ? t.ReleaseDate : t.FirstAirDate), Text(t.Overview), TmdbPoster(t.PosterPath), Positive(t.Id), null,
            State(match is not null, hasFiles), null, IsAnime(t) || (match is not null && IsAnime(match)))
        {
            TmdbRating = DetailMap.Rating(t.VoteAverage),
        };
    }

    /// <summary>Year from an ISO date ("2021-10-22"), or null.</summary>
    public static int? Year(string? date) =>
        date is { Length: >= 4 } && int.TryParse(date.AsSpan(0, 4), NumberStyles.None, CultureInfo.InvariantCulture, out var y) && y > 1800 ? y : null;

    public static string? TmdbPoster(string? path) =>
        string.IsNullOrWhiteSpace(path) || !path.StartsWith('/') || path.Contains("..") ? null : TmdbImageBase + PosterSize + path.Trim();

    /// <summary>
    /// The poster as an absolute https URL: the Arr "poster" image (resized to w342 when it is a TMDB image), else
    /// Radarr's remotePoster. Null when neither is a usable https URL.
    /// </summary>
    public static string? PosterUrl(List<ArrImage>? images, string? remotePoster) => ImageUrl(images, "poster", PosterSize, remotePoster);

    /// <summary>An Arr image of the given cover type as https (TMDB images resized to <paramref name="size"/>), else the fallback.</summary>
    public static string? ImageUrl(List<ArrImage>? images, string coverType, string size, string? fallback = null)
    {
        var url = images?.FirstOrDefault(i => string.Equals(i.CoverType, coverType, StringComparison.OrdinalIgnoreCase) && Https(i.RemoteUrl) is not null)?.RemoteUrl
                  ?? fallback;
        url = Https(url);
        if (url is null) return null;
        if (url.StartsWith(TmdbImageBase, StringComparison.OrdinalIgnoreCase))
        {
            var rest = url[TmdbImageBase.Length..];
            var slash = rest.IndexOf('/');
            if (slash > 0) return TmdbImageBase + size + rest[slash..];
        }
        return url;
    }

    /// <summary>A TMDB image path ("/x.jpg") at the given size, or null.</summary>
    public static string? TmdbImage(string? path, string size) =>
        string.IsNullOrWhiteSpace(path) || !path.StartsWith('/') || path.Contains("..") ? null : TmdbImageBase + size + path.Trim();

    /// <summary>Items without the titles in <paramref name="dismissed"/> (matched by kind and tmdbId).</summary>
    public static List<DiscoverItem> WithoutDismissed(IEnumerable<DiscoverItem> items, HashSet<(string Kind, int TmdbId)> dismissed) =>
        dismissed.Count == 0 ? items.ToList() : items.Where(i => i.TmdbId is not { } id || !dismissed.Contains((i.Kind, id))).ToList();

    public static string? Https(string? url)
    {
        if (string.IsNullOrWhiteSpace(url)) return null;
        url = url.Trim();
        if (url.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) url = "https://" + url[7..];
        return Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == "https" ? url : null;
    }

    /// <summary>TMDB v3 API keys are 32 hex characters (sent as ?api_key=); anything else is a v4 read token (Bearer).</summary>
    public static bool IsTmdbV3Key(string key) => key.Length == 32 && key.All(char.IsAsciiHexDigit);

    // ---- Add defaults ----

    /// <summary>
    /// The quality profile to add with: the saved one while it still exists, else the only profile, else the one
    /// named "1080+". Null means an admin has to pick one in Settings.
    /// </summary>
    public static int? ResolveProfile(int? saved, IReadOnlyList<ArrQualityProfile> profiles)
    {
        if (saved is { } id && profiles.Any(p => p.Id == id)) return id;
        if (profiles.Count == 1) return profiles[0].Id;
        return profiles.FirstOrDefault(p => string.Equals(p.Name?.Trim(), "1080+", StringComparison.OrdinalIgnoreCase))?.Id;
    }

    /// <summary>The root folder to add into: the saved one while it still exists, else the first. Null when there is none.</summary>
    public static string? ResolveRoot(string? saved, IReadOnlyList<ArrRootFolder> roots)
    {
        var paths = roots.Select(r => r.Path).Where(p => !string.IsNullOrWhiteSpace(p)).Select(p => p!).ToList();
        if (saved is not null)
        {
            var hit = paths.FirstOrDefault(p => SamePath(p, saved));
            if (hit is not null) return hit;
        }
        return paths.Count > 0 ? paths[0] : null;
    }

    private static bool SamePath(string a, string b) =>
        string.Equals(a.Trim().TrimEnd('/', '\\'), b.Trim().TrimEnd('/', '\\'), StringComparison.Ordinal);

    // ---- POST bodies (JsonObject, so the lookup's fields pass through without a typed model; AOT-safe) ----

    public static int? Int(JsonNode? n) => n is JsonValue v && v.TryGetValue<int>(out var i) ? i : null;
    public static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    /// <summary>The title of a lookup result, for messages.</summary>
    public static string TitleOf(JsonNode? lookup) => Text(Str(lookup?["title"])) ?? "This title";

    /// <summary>True when the lookup result is already in the Arr library (it carries a database id).</summary>
    public static bool InLibrary(JsonNode? lookup) => Int(lookup?["id"]) > 0;

    private static void Copy(JsonObject from, JsonObject to, params string[] keys)
    {
        foreach (var k in keys)
            if (from[k] is { } v) to[k] = v.DeepClone();
    }

    /// <summary>POST /api/v3/movie from a Radarr lookup result: monitored, available once released, search right away.</summary>
    public static JsonObject MovieBody(JsonObject lookup, int profileId, string rootFolder)
    {
        var body = new JsonObject();
        Copy(lookup, body, "title", "originalTitle", "tmdbId", "imdbId", "year", "titleSlug", "images");
        body["qualityProfileId"] = profileId;
        body["rootFolderPath"] = rootFolder;
        body["monitored"] = true;
        body["minimumAvailability"] = "released";
        body["addOptions"] = new JsonObject { ["searchForMovie"] = true };
        return body;
    }

    /// <summary>
    /// Which seasons a series add monitors. Season 0 (specials) is never monitored. all = every season, first = the
    /// lowest regular season, latest = the highest, pick = only <paramref name="picked"/>. A series without regular
    /// seasons gets first/latest like all (nothing to choose between).
    /// </summary>
    public static Dictionary<int, bool> SeasonFlags(IEnumerable<int> numbers, string mode, IReadOnlyCollection<int>? picked)
    {
        var all = numbers.Distinct().ToList();
        var regular = all.Where(n => n > 0).ToList();
        var flags = new Dictionary<int, bool>();
        foreach (var n in all)
            flags[n] = n > 0 && mode switch
            {
                "first" => n == regular.Min(),
                "latest" => n == regular.Max(),
                "pick" => picked?.Contains(n) == true,
                _ => true,
            };
        return flags;
    }

    /// <summary>
    /// POST /api/v3/series from a Sonarr lookup result: season folders, search for missing, and the seasons chosen by
    /// <paramref name="mode"/> (all|first|latest|pick, see <see cref="SeasonFlags"/>). Specials stay unmonitored.
    /// A title detected as anime is added with seriesType "anime" (absolute numbering); otherwise the lookup's type.
    /// </summary>
    public static JsonObject SeriesBody(JsonObject lookup, int profileId, string rootFolder, string mode = "all", IReadOnlyCollection<int>? picked = null)
    {
        var body = new JsonObject();
        Copy(lookup, body, "title", "tvdbId", "tmdbId", "imdbId", "year", "titleSlug", "images");
        var seasons = new JsonArray();
        var objects = (lookup["seasons"] as JsonArray)?.OfType<JsonObject>().ToList() ?? [];
        var flags = SeasonFlags(objects.Select(o => Int(o["seasonNumber"])).OfType<int>(), mode, picked);
        foreach (var so in objects)
        {
            var copy = (JsonObject)so.DeepClone();
            copy["monitored"] = Int(so["seasonNumber"]) is { } n && flags.GetValueOrDefault(n);
            seasons.Add((JsonNode)copy);
        }
        body["seasons"] = seasons;
        body["qualityProfileId"] = profileId;
        body["rootFolderPath"] = rootFolder;
        body["monitored"] = true;
        body["seasonFolder"] = true;
        body["seriesType"] = IsAnime(lookup) ? "anime" : Text(Str(lookup["seriesType"])) ?? "standard";
        // Sonarr v4 (src/NzbDrone.Core/Tv/MonitoringOptions.cs, EpisodeMonitoredService.cs): MonitorTypes.Skip
        // "skip[s] episode level monitoring and use[s] season information when series was added", so the per-season
        // flags above decide for pick (None unmonitors everything and the series itself, see AddSeriesService; Unknown
        // takes the legacy path). first/latest use FirstSeason / LastSeason (LatestSeason is [Obsolete]).
        var monitor = mode switch { "first" => "firstSeason", "latest" => "lastSeason", "pick" => "skip", _ => "all" };
        body["addOptions"] = new JsonObject { ["monitor"] = monitor, ["searchForMissingEpisodes"] = true };
        return body;
    }
}
