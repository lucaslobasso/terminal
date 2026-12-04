using System.Globalization;

namespace Terminal.Server;

/// <summary>
/// A title a "Because you watched" row starts from. Kind movie|series; Reason watched|favorite. Ids as known: Jellyfin
/// gives provider ids (any of them may be missing), a "watched" dismissal gives the TMDB id directly.
/// </summary>
public sealed record RecSeed(string Kind, int? Tmdb, int? Tvdb, string? Imdb, string Title, DateTimeOffset At, string Reason);

/// <summary>
/// Pure logic of the "Because you watched" rows: seeds from Jellyfin history and "watched" marks, which seeds to try,
/// and the filtering of TMDB recommendations. The I/O lives in RequestService.Recommend.cs.
/// </summary>
public static class RecommendMap
{
    public const int MaxRows = 3;
    public const int MaxMovieRows = 1;
    public const int MaxCandidates = 8;
    public const int MinRowItems = 4;
    public const int MaxRowItems = 20;

    private static string? Text(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    private static int? PositiveInt(string? s) =>
        int.TryParse(s, NumberStyles.None, CultureInfo.InvariantCulture, out var v) && v > 0 ? v : null;

    /// <summary>An IMDb id ("tt" + digits), or null.</summary>
    public static string? ImdbId(string? s)
    {
        s = Text(s);
        return s is { Length: >= 3 and <= 16 } && s.StartsWith("tt", StringComparison.Ordinal) && s[2..].All(char.IsAsciiDigit) ? s : null;
    }

    private static RecSeed? FromIds(string kind, JfItem ids, string? title, DateTimeOffset at, string reason)
    {
        var name = Text(title);
        if (name is null) return null;
        var tmdb = PositiveInt(ids.Provider("Tmdb"));
        var tvdb = PositiveInt(ids.Provider("Tvdb"));
        var imdb = ImdbId(ids.Provider("Imdb"));
        if (tmdb is null && tvdb is null && imdb is null) return null;
        return new RecSeed(kind, tmdb, tvdb, imdb, name, at, reason);
    }

    /// <summary>
    /// Seeds from the user's played items and Continue Watching. Movies are seeds themselves; episodes count for their
    /// series, at the latest date any of its episodes was played. <paramref name="byId"/> holds the series (and any
    /// item whose provider ids were not in the list) with ProviderIds. Items without a usable id are dropped. Newest first.
    /// </summary>
    public static List<RecSeed> SeedsFromJellyfin(IEnumerable<JfItem> played, IEnumerable<JfItem> resume, IReadOnlyDictionary<string, JfItem> byId)
    {
        // Key: the Jellyfin id of the movie or series; value: the latest date.
        var latest = new Dictionary<string, (string Kind, DateTimeOffset At, JfItem Source)>();
        foreach (var item in played.Concat(resume))
        {
            var at = item.UserData?.LastPlayedDate ?? DateTimeOffset.MinValue;
            string key, kind;
            if (item.Type == "Movie") (key, kind) = (item.Id, "movie");
            else if (item.Type == "Episode" && !string.IsNullOrEmpty(item.SeriesId)) (key, kind) = (item.SeriesId, "series");
            else continue;
            if (key.Length == 0) continue;
            if (!latest.TryGetValue(key, out var hit) || at > hit.At) latest[key] = (kind, at, item);
        }

        var seeds = new List<RecSeed>();
        foreach (var (key, (kind, at, source)) in latest)
        {
            RecSeed? seed;
            if (kind == "series")
            {
                if (!byId.TryGetValue(key, out var series)) continue;
                seed = FromIds("series", series, series.Name ?? source.SeriesName, at, "watched");
            }
            else
            {
                var ids = source.ProviderIds is { Count: > 0 } ? source : byId.GetValueOrDefault(key) ?? source;
                seed = FromIds("movie", ids, source.Name ?? ids.Name, at, "watched");
            }
            if (seed is not null) seeds.Add(seed);
        }
        return seeds.OrderByDescending(s => s.At).ToList();
    }

    /// <summary>Favorite movies and series as seeds (reason favorite); used only when there is no history at all.</summary>
    public static List<RecSeed> SeedsFromFavorites(IEnumerable<JfItem> favorites) =>
        favorites.Select(f => f.Type switch
            {
                "Movie" => FromIds("movie", f, f.Name, f.UserData?.LastPlayedDate ?? DateTimeOffset.MinValue, "favorite"),
                "Series" => FromIds("series", f, f.Name, f.UserData?.LastPlayedDate ?? DateTimeOffset.MinValue, "favorite"),
                _ => null,
            })
            .Where(s => s is not null).Select(s => s!).ToList();

    /// <summary>Titles the user marked as watched elsewhere (a dismissal with reason "watched"), as seeds.</summary>
    public static List<RecSeed> SeedsFromWatchedMarks(IEnumerable<DismissedEntry> dismissed) =>
        dismissed.Where(d => d.Reason == "watched" && d.TmdbId > 0 && Text(d.Title) is not null)
            .Select(d => new RecSeed(d.Kind == "movie" ? "movie" : "series", d.TmdbId, null, null, d.Title.Trim(), ParseAt(d.At), "watched"))
            .ToList();

    private static DateTimeOffset ParseAt(string? at) =>
        DateTimeOffset.TryParse(at, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t) ? t : DateTimeOffset.MinValue;

    /// <summary>
    /// The seeds to use: Jellyfin history and "watched" marks together, newest first; favorites only when both are empty.
    /// </summary>
    public static List<RecSeed> MergeSeeds(IEnumerable<RecSeed> jellyfin, IEnumerable<RecSeed> watchedMarks, IEnumerable<RecSeed>? favorites)
    {
        var history = jellyfin.Concat(watchedMarks).OrderByDescending(s => s.At).ToList();
        return history.Count > 0 ? history : (favorites ?? []).ToList();
    }

    /// <summary>True when the two seeds are the same title (same kind and any shared id).</summary>
    public static bool Same(RecSeed a, RecSeed b) =>
        a.Kind == b.Kind && ((a.Tmdb is { } t && t == b.Tmdb) || (a.Tvdb is { } v && v == b.Tvdb) || (a.Imdb is { } i && i == b.Imdb));

    /// <summary>
    /// The candidates to try, in order: newest first, one per title, at most <paramref name="max"/>. More candidates than
    /// rows, so a seed whose row comes out empty can be replaced (<see cref="BuildRowsAsync"/> applies the row caps).
    /// </summary>
    public static List<RecSeed> PickSeeds(IEnumerable<RecSeed> seeds, int max = MaxCandidates)
    {
        var picked = new List<RecSeed>();
        foreach (var s in seeds.OrderByDescending(s => s.At))
        {
            if (picked.Count >= max) break;
            if (!picked.Any(p => Same(p, s))) picked.Add(s);
        }
        return picked;
    }

    /// <summary>
    /// Tries the candidates in order and keeps up to <paramref name="maxRows"/> rows, at most <paramref name="maxMovieRows"/>
    /// of them from a movie seed. <paramref name="rowFor"/> returns the row's items, or null when the seed gives no row
    /// (failure or too few items); it is not called for a candidate the caps already rule out.
    /// </summary>
    public static async Task<List<RecommendRow>> BuildRowsAsync(IEnumerable<RecSeed> candidates, Func<RecSeed, Task<List<DiscoverItem>?>> rowFor,
        int maxRows = MaxRows, int maxMovieRows = MaxMovieRows)
    {
        var rows = new List<RecommendRow>();
        var movies = 0;
        foreach (var seed in candidates)
        {
            if (rows.Count >= maxRows) break;
            if (seed.Kind == "movie" && movies >= maxMovieRows) continue;
            var items = await rowFor(seed);
            if (items is null) continue;
            rows.Add(new RecommendRow(seed.Title, seed.Kind, seed.Reason, items));
            if (seed.Kind == "movie") movies++;
        }
        return rows;
    }

    /// <summary>
    /// One row's items from TMDB recommendations of the given kind: no poster, excluded (library, dismissed, seeds) and
    /// already shown (<paramref name="seen"/>) titles are dropped; at most <paramref name="take"/>. Null when fewer than
    /// <see cref="MinRowItems"/> are left; otherwise the items are added to <paramref name="seen"/>.
    /// State and anime flag are mapped like trending (<see cref="DiscoverMap.FromTmdb"/>).
    /// </summary>
    public static List<DiscoverItem>? Filter(IEnumerable<TmdbItem> recs, string kind, IReadOnlySet<(string Kind, int TmdbId)> exclude,
        ISet<(string Kind, int TmdbId)> seen, IEnumerable<ArrMedia> library, int take = MaxRowItems)
    {
        var lib = library as IReadOnlyCollection<ArrMedia> ?? library.ToList();
        var items = new List<DiscoverItem>();
        var ids = new HashSet<int>();
        foreach (var t in recs)
        {
            if (items.Count >= take) break;
            if (t.Id <= 0 || DiscoverMap.TmdbPoster(t.PosterPath) is null) continue;
            var key = (kind, t.Id);
            if (exclude.Contains(key) || seen.Contains(key) || !ids.Add(t.Id)) continue;
            items.Add(DiscoverMap.FromTmdb(t, kind, lib));
        }
        if (items.Count < MinRowItems) return null;
        foreach (var i in items) seen.Add((kind, i.TmdbId!.Value));
        return items;
    }

    /// <summary>(kind, TMDB id) of Jellyfin library movies and series.</summary>
    public static HashSet<(string Kind, int TmdbId)> JellyfinLibraryIds(IEnumerable<JfItem> items)
    {
        var set = new HashSet<(string, int)>();
        foreach (var i in items)
        {
            var kind = i.Type switch { "Movie" => "movie", "Series" => "series", _ => null };
            if (kind is not null && PositiveInt(i.Provider("Tmdb")) is { } id) set.Add((kind, id));
        }
        return set;
    }
}
