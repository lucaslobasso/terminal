using System.Globalization;
using System.Text.Json.Nodes;

namespace Terminal.Server;

/// <summary>Metadata for a detail page, from Radarr/Sonarr or from TMDB. Empty lists and nulls when unknown.</summary>
public sealed record DetailParts(string? Backdrop, List<string> Genres, int? Runtime, double? Rating, string? Certification, string? Network,
    string? Studio, int? SeasonCount, string? Status, string? ReleaseDate, List<TrailerRef> Trailers, List<CastMember> Cast, string? Overview,
    bool Anime = false, List<SeasonInfo>? TmdbSeasons = null)
{
    public static readonly DetailParts Empty = new(null, [], null, null, null, null, null, null, null, null, [], [], null);
}

/// <summary>
/// Pure mapping for the detail page of a title from Search: Radarr/Sonarr resources and TMDB details (with credits and
/// videos) to <see cref="DiscoverDetail"/>, trailer choice and the yt-resolver fallback pick.
/// </summary>
public static class DetailMap
{
    public const string BackdropSize = "w1280";
    public const string ProfileSize = "w185";
    public const int MaxCast = 15;
    public const int MaxTrailers = 5;

    private static string? Text(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    private static string? Str(JsonNode? n) => Text(DiscoverMap.Str(n));

    public static double? Dbl(JsonNode? n) => n is JsonValue v && v.TryGetValue<double>(out var d) && double.IsFinite(d) ? d : null;

    private static int? PositiveInt(JsonNode? n)
    {
        var d = Dbl(n);
        return d is > 0 and < int.MaxValue ? (int)Math.Round(d.Value) : null;
    }

    /// <summary>A 0-10 rating with one decimal; 0 (no votes) and junk are null.</summary>
    public static double? Rating(double? value) => value is > 0 and <= 10 ? Math.Round(value.Value, 1) : null;

    /// <summary>The date part (yyyy-MM-dd) of an ISO date or date-time; null for missing or placeholder dates.</summary>
    public static string? IsoDate(string? s)
    {
        if (string.IsNullOrWhiteSpace(s) || s.Length < 10) return null;
        return DateOnly.TryParseExact(s.AsSpan(0, 10), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) && d.Year > 1900
            ? d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null;
    }

    private static List<string> Names(JsonNode? array, string? field = null)
    {
        var list = new List<string>();
        if (array is not JsonArray a) return list;
        foreach (var x in a)
            if ((field is null ? Str(x) : Str(x?[field])) is { } s && !list.Contains(s, StringComparer.OrdinalIgnoreCase)) list.Add(s);
        return list;
    }

    private static List<ArrImage> Images(JsonNode? images) =>
        images is JsonArray a
            ? a.OfType<JsonObject>().Select(i => new ArrImage { CoverType = Str(i["coverType"]), RemoteUrl = Str(i["remoteUrl"]) }).ToList()
            : [];

    /// <summary>Radarr's status ("announced", "inCinemas", "released") or Sonarr's ("continuing", "ended", "upcoming") for people.</summary>
    public static string? StatusText(string? arrStatus) => arrStatus?.Trim().ToLowerInvariant() switch
    {
        "tba" => "TBA",
        "announced" => "Announced",
        "incinemas" => "In cinemas",
        "released" => "Released",
        "continuing" => "Continuing",
        "ended" => "Ended",
        "upcoming" => "Upcoming",
        _ => null,
    };

    /// <summary>
    /// Radarr movie (library or lookup): ratings is {tmdb:{value}, imdb:{value}} on Radarr v4+, {value} on v3.
    /// Release date: in cinemas, else digital, else physical.
    /// </summary>
    public static DetailParts FromRadarr(JsonObject m)
    {
        var r = m["ratings"];
        var rating = Rating(Dbl(r?["tmdb"]?["value"])) ?? Rating(Dbl(r?["imdb"]?["value"])) ?? Rating(Dbl(r?["value"]));
        var trailers = new List<TrailerRef>();
        if (Str(m["youTubeTrailerId"]) is { } yt && YouTube.IsValidId(yt)) trailers.Add(new TrailerRef("Trailer", yt));
        return new DetailParts(
            DiscoverMap.ImageUrl(Images(m["images"]), "fanart", BackdropSize),
            Names(m["genres"]), PositiveInt(m["runtime"]), rating, Str(m["certification"]), null, Str(m["studio"]), null,
            StatusText(Str(m["status"])),
            IsoDate(Str(m["inCinemas"])) ?? IsoDate(Str(m["digitalRelease"])) ?? IsoDate(Str(m["physicalRelease"])),
            trailers, [], Str(m["overview"]), DiscoverMap.IsAnime(m));
    }

    /// <summary>Sonarr series (library or lookup). Season count leaves out specials (season 0).</summary>
    public static DetailParts FromSonarr(JsonObject s)
    {
        int? seasons = s["seasons"] is JsonArray a ? a.OfType<JsonObject>().Count(x => DiscoverMap.Int(x["seasonNumber"]) > 0) : null;
        if (seasons is 0) seasons = PositiveInt(s["statistics"]?["seasonCount"]);
        return new DetailParts(
            DiscoverMap.ImageUrl(Images(s["images"]), "fanart", BackdropSize),
            Names(s["genres"]), PositiveInt(s["runtime"]), Rating(Dbl(s["ratings"]?["value"])), Str(s["certification"]), Str(s["network"]), null,
            seasons is > 0 ? seasons : null, StatusText(Str(s["status"])), IsoDate(Str(s["firstAired"])), [], [], Str(s["overview"]),
            DiscoverMap.IsAnime(s));
    }

    /// <summary>TMDB YouTube trailers and teasers: official first, trailers before teasers, then TMDB's order. Deduplicated.</summary>
    public static List<TrailerRef> TmdbTrailers(JsonNode? videos)
    {
        if (videos?["results"] is not JsonArray results) return [];
        return results.OfType<JsonObject>()
            .Select((v, i) => (Video: v, Index: i, Type: Str(v["type"]), Key: Str(v["key"])))
            .Where(x => string.Equals(Str(x.Video["site"]), "YouTube", StringComparison.OrdinalIgnoreCase)
                        && x.Type is "Trailer" or "Teaser" && YouTube.IsValidId(x.Key))
            .OrderBy(x => x.Video["official"] is JsonValue o && o.TryGetValue<bool>(out var b) && b ? 0 : 1)
            .ThenBy(x => x.Type == "Trailer" ? 0 : 1)
            .ThenBy(x => x.Index)
            .DistinctBy(x => x.Key)
            .Take(MaxTrailers)
            .Select(x => new TrailerRef(Str(x.Video["name"]) ?? x.Type!, x.Key!))
            .ToList();
    }

    /// <summary>Top-billed cast: movie credits.cast (character) or TV aggregate_credits.cast (roles[].character).</summary>
    public static List<CastMember> Cast(JsonNode? credits)
    {
        if (credits?["cast"] is not JsonArray cast) return [];
        return cast.OfType<JsonObject>()
            .Select((c, i) => (Person: c, Index: i, Order: Dbl(c["order"]) ?? double.MaxValue))
            .Where(x => Str(x.Person["name"]) is not null)
            .OrderBy(x => x.Order).ThenBy(x => x.Index)
            .Take(MaxCast)
            .Select(x =>
            {
                var character = Str(x.Person["character"])
                                ?? (x.Person["roles"] as JsonArray)?.OfType<JsonObject>().Select(r => Str(r["character"])).FirstOrDefault(c => c is not null);
                return new CastMember(Str(x.Person["name"])!, character, DiscoverMap.TmdbImage(Str(x.Person["profile_path"]), ProfileSize));
            })
            .ToList();
    }

    /// <summary>TMDB /movie/{id}?append_to_response=credits,videos or /tv/{id}?append_to_response=aggregate_credits,videos.</summary>
    public static DetailParts FromTmdb(JsonObject t, string kind)
    {
        var movie = kind == "movie";
        var genres = Names(t["genres"], "name");
        var runtime = movie ? PositiveInt(t["runtime"]) : (t["episode_run_time"] as JsonArray)?.Select(PositiveInt).FirstOrDefault(x => x is not null);
        var countries = (t["origin_country"] as JsonArray)?.Select(Str).Where(x => x is not null).Select(x => x!).ToList();
        return new DetailParts(
            DiscoverMap.TmdbImage(Str(t["backdrop_path"]), BackdropSize),
            genres, runtime, Rating(Dbl(t["vote_average"])), null,
            movie ? null : Names(t["networks"], "name").FirstOrDefault(),
            movie ? Names(t["production_companies"], "name").FirstOrDefault() : null,
            movie ? null : PositiveInt(t["number_of_seasons"]),
            Str(t["status"]),
            IsoDate(Str(t[movie ? "release_date" : "first_air_date"])),
            TmdbTrailers(t["videos"]),
            Cast(t[movie ? "credits" : "aggregate_credits"]),
            Str(t["overview"]),
            DiscoverMap.IsAnime(genres, Str(t["original_language"]), null, countries),
            movie ? null : TmdbSeasons(t["seasons"]));
    }

    /// <summary>TMDB /tv/{id} seasons[]: regular seasons only (season_number above 0) with episode_count and name.</summary>
    public static List<SeasonInfo> TmdbSeasons(JsonNode? seasons) =>
        seasons is JsonArray a
            ? a.OfType<JsonObject>()
                .Select(s => (Number: DiscoverMap.Int(s["season_number"]), Episodes: PositiveInt(s["episode_count"]), Name: Str(s["name"])))
                .Where(s => s.Number is > 0)
                .DistinctBy(s => s.Number)
                .Select(s => new SeasonInfo(s.Number!.Value, s.Episodes, s.Name))
                .ToList()
            : [];

    /// <summary>The regular season numbers (above 0) of a Sonarr lookup or series resource.</summary>
    public static List<int> LookupSeasonNumbers(JsonObject? sonarr) =>
        (sonarr?["seasons"] as JsonArray)?.OfType<JsonObject>().Select(s => DiscoverMap.Int(s["seasonNumber"])).OfType<int>().Where(n => n > 0)
            .Distinct().Order().ToList() ?? [];

    /// <summary>
    /// The seasons a series add can choose from: Sonarr's own regular seasons (what an add can monitor), each with
    /// TMDB's episode count and name when TMDB knows that season. Sorted; never season 0.
    /// </summary>
    public static List<SeasonInfo> Seasons(IEnumerable<int> sonarrNumbers, IEnumerable<SeasonInfo>? tmdb)
    {
        var known = (tmdb ?? []).Where(s => s.Number > 0).DistinctBy(s => s.Number).ToDictionary(s => s.Number);
        return sonarrNumbers.Where(n => n > 0).Distinct().Order().Select(n => known.GetValueOrDefault(n) ?? new SeasonInfo(n, null, null)).ToList();
    }

    /// <summary>The first yt-resolver search result with a valid id, as a trailer.</summary>
    public static TrailerRef? PickYtTrailer(IEnumerable<YtSearchResult> results) =>
        results.Where(r => YouTube.IsValidId(r.Id)).Select(r => new TrailerRef(Text(r.Title) ?? "Trailer", r.Id!)).FirstOrDefault();

    public static string TrailerQuery(string title, int? year) => year is { } y ? $"{title} {y} official trailer" : $"{title} official trailer";

    /// <summary>
    /// The page: the Arr resource wins for its own facts (genres, runtime, rating, certification, status, dates), TMDB
    /// fills gaps and supplies cast and the backdrop (w1280 preferred). Trailers: TMDB's, then Radarr's, then the
    /// yt-resolver pick when there are none.
    /// </summary>
    public static DiscoverDetail Compose(DiscoverItem item, DetailParts arr, DetailParts? tmdb, TrailerRef? ytFallback, IEnumerable<int>? sonarrSeasons = null)
    {
        tmdb ??= DetailParts.Empty;
        var trailers = tmdb.Trailers.Concat(arr.Trailers).DistinctBy(t => t.YoutubeId).Take(MaxTrailers).ToList();
        if (trailers.Count == 0 && ytFallback is not null) trailers.Add(ytFallback);
        return new DiscoverDetail(item.Kind, item.Title, item.Year, item.Overview ?? arr.Overview ?? tmdb.Overview, item.PosterUrl, item.TmdbId, item.TvdbId,
            item.State, item.Progress, item.Anime || arr.Anime || tmdb.Anime,
            tmdb.Backdrop ?? arr.Backdrop,
            arr.Genres.Count > 0 ? arr.Genres : tmdb.Genres,
            arr.Runtime ?? tmdb.Runtime,
            arr.Rating ?? tmdb.Rating,
            arr.Certification ?? tmdb.Certification,
            arr.Network ?? tmdb.Network,
            arr.Studio ?? tmdb.Studio,
            arr.SeasonCount ?? tmdb.SeasonCount,
            arr.Status ?? tmdb.Status,
            arr.ReleaseDate ?? tmdb.ReleaseDate,
            tmdb.Cast,
            trailers,
            item.Kind == "movie" ? [] : Seasons(sonarrSeasons ?? [], tmdb.TmdbSeasons))
        {
            TmdbRating = tmdb.Rating,
        };
    }
}
