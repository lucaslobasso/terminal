using System.Globalization;
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Xml;

namespace Terminal.Server;

// Letterboxd -> Terminal sync (owner only). Letterboxd has no usable API: recent diary entries come from the public RSS
// feed, older history from a one-time data export zip. Pure logic lives here; I/O in LetterboxdService.cs; storage in
// Store.Letterboxd.cs.

/// <summary>
/// One film the owner logged on Letterboxd (key: TMDB id). WatchedDate is yyyy-MM-dd or null; Rating 0.5-5 in 0.5 steps;
/// Source rss|export. JellyfinId/MarkedAt are set once Terminal marked the library movie played (MarkedAt ISO UTC).
/// </summary>
public sealed record LetterboxdEntry(int TmdbId, string Title, int? Year, string? WatchedDate, double? Rating, string? Review,
    bool Rewatch, bool Liked, string? LetterboxdUri, string Source, string? PosterUrl = null, string? JellyfinId = null,
    string? MarkedAt = null);

/// <summary>A film from the export that could not be tied to a TMDB id.</summary>
public sealed record LetterboxdUnmatched(string Name, int? Year, string? LetterboxdUri, string? WatchedDate, double? Rating, string Reason);

/// <summary>A film as read from the export zip, before matching (one per film after merging the CSV files).</summary>
public sealed record LetterboxdFilm(string Name, int? Year, string? LetterboxdUri, string? WatchedDate, double? Rating, string? Review,
    bool Rewatch, bool Liked);

// ---- API shapes (camelCase) ----

/// <summary>LetterboxdList: the slug of the owner's auto-download list (the Radarr feed).</summary>
public sealed record LetterboxdSettings(string LetterboxdUser, bool LetterboxdEnabled, string LetterboxdList = LetterboxdSettings.DefaultList)
{
    public const string DefaultList = "to-download";
}

/// <summary>Result of the last RSS sync or export import. At is ISO UTC; Error null when it went fine.</summary>
public sealed record LetterboxdLastSync(string At, string Source, int Read, int Added, int Updated, int Marked, int Dismissed,
    int Unmatched, string? Error);

public sealed record LetterboxdStatus(bool Available, LetterboxdSettings Settings, string? OwnerUserId, bool Running,
    LetterboxdLastSync? LastSync, int Entries, int FromRss, int FromExport, int Marked, List<LetterboxdUnmatched> Unmatched,
    LetterboxdSyncResult? LastResult, LetterboxdScrapeStatus Scrape, int Watchlist, int List, string? FeedUrl, int SkippedStreaming = 0);

/// <summary>What auto-remove would delete on its next run, with the films just marked played counted in.</summary>
public sealed record AutoRemovePreview(bool Enabled, int Days, int Count, int FromLetterboxd, List<PendingRemoval> Items);

public sealed record LetterboxdSyncResult(string Source, int Read, int Added, int Updated, int Matched, int Unmatched, int Marked,
    int AlreadyPlayed, int NotInLibrary, int SkippedAddedLater, int Dismissed, List<string> Errors, AutoRemovePreview? AutoRemoveWouldDelete);

public sealed record LetterboxdEntryResponse(int TmdbId, string Title, int? Year, string? WatchedDate, double? Rating, string? Review,
    bool Rewatch, bool Liked, string? LetterboxdUri);

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(LetterboxdStatus))]
[JsonSerializable(typeof(LetterboxdSettings))]
[JsonSerializable(typeof(LetterboxdLastSync))]
[JsonSerializable(typeof(LetterboxdSyncResult))]
[JsonSerializable(typeof(LetterboxdEntryResponse))]
internal sealed partial class LetterboxdJson : JsonSerializerContext;

/// <summary>TMDB /search/movie answer (only what matching reads).</summary>
public sealed class TmdbMovieSearch
{
    public List<TmdbMovieHit> Results { get; set; } = [];
}

public sealed class TmdbMovieHit
{
    public int Id { get; set; }
    public string? Title { get; set; }
    [JsonPropertyName("original_title")] public string? OriginalTitle { get; set; }
    [JsonPropertyName("release_date")] public string? ReleaseDate { get; set; }
    [JsonPropertyName("poster_path")] public string? PosterPath { get; set; }

    public int? Year => ReleaseDate is { Length: >= 4 } d && int.TryParse(d.AsSpan(0, 4), NumberStyles.None, CultureInfo.InvariantCulture, out var y) ? y : null;
}

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true,
    NumberHandling = JsonNumberHandling.AllowReadingFromString)]
[JsonSerializable(typeof(TmdbMovieSearch))]
internal sealed partial class LetterboxdUpstreamJson : JsonSerializerContext;

/// <summary>Value checks shared by the parsers and the store.</summary>
public static class LetterboxdValues
{
    /// <summary>A Letterboxd username: 1-40 ASCII letters, digits or underscores.</summary>
    public static bool ValidUser(string? s) => s is { Length: >= 1 and <= 40 } && s.All(c => char.IsAsciiLetterOrDigit(c) || c == '_');

    /// <summary>A Letterboxd list slug: 1-80 of a-z, 0-9 and dashes.</summary>
    public static bool ValidList(string? s) => s is { Length: >= 1 and <= 80 } && s.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '-' || c == '_');

    public static bool ValidTmdb(int id) => id is >= 1 and <= 100000000;

    /// <summary>yyyy-MM-dd, or null for anything else.</summary>
    public static string? Date(string? s)
    {
        s = s?.Trim();
        return DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
            ? d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null;
    }

    public static int? Year(string? s) =>
        int.TryParse(s?.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var y) && y is >= 1800 and <= 2200 ? y : null;

    /// <summary>0.5-5 in 0.5 steps, or null.</summary>
    public static double? Rating(string? s) =>
        double.TryParse(s?.Trim(), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var r) ? Rating(r) : null;

    public static double? Rating(double r) => r is >= 0.5 and <= 5 && Math.Abs(r * 2 - Math.Round(r * 2)) < 1e-9 ? Math.Round(r * 2) / 2 : null;

    public static bool YesNo(string? s) => s?.Trim() is { } t && (t.Equals("yes", StringComparison.OrdinalIgnoreCase) || t.Equals("true", StringComparison.OrdinalIgnoreCase));

    /// <summary>Trimmed text capped to max characters (control characters other than newlines and tabs dropped); null when empty.</summary>
    public static string? Text(string? s, int max)
    {
        if (s is null) return null;
        var sb = new StringBuilder(s.Length);
        foreach (var c in s) if (!char.IsControl(c) || c is '\n' or '\t') sb.Append(c);
        var t = sb.ToString().Trim();
        if (t.Length == 0) return null;
        return t.Length > max ? t[..max] : t;
    }

    /// <summary>An http(s) URL up to 500 characters, else null.</summary>
    public static string? Url(string? s) => s is { Length: <= 500 } && Uri.TryCreate(s.Trim(), UriKind.Absolute, out var u) && u.Scheme is "http" or "https" ? s.Trim() : null;
}

/// <summary>Parses the public Letterboxd RSS feed (https://letterboxd.com/&lt;user&gt;/rss/) with XmlReader (AOT-safe).</summary>
public static partial class LetterboxdRss
{
    private const string Lb = "letterboxd";
    private const string Tmdb = "themoviedb";

    /// <summary>The film diary entries of the feed. Lists, TV (tmdb:tvId) and items without tmdb:movieId are skipped.</summary>
    public static List<LetterboxdEntry> Parse(Stream xml)
    {
        var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Ignore, XmlResolver = null, IgnoreComments = true, IgnoreWhitespace = true };
        using var r = XmlReader.Create(xml, settings);
        var list = new List<LetterboxdEntry>();
        while (r.ReadToFollowing("item"))
        {
            if (r.NamespaceURI.Length != 0 || r.IsEmptyElement) continue;
            var fields = new Dictionary<string, string>();
            using (var sub = r.ReadSubtree())
            {
                sub.Read(); // <item>
                sub.Read(); // first child
                while (!sub.EOF)
                {
                    if (sub.NodeType != XmlNodeType.Element || sub.Depth != 1) { sub.Read(); continue; }
                    var key = Key(sub.NamespaceURI, sub.LocalName);
                    if (key is null || sub.IsEmptyElement) { sub.Skip(); continue; }
                    try
                    {
                        fields.TryAdd(key, sub.ReadElementContentAsString()); // moves past the end tag
                    }
                    catch (XmlException)
                    {
                        sub.Skip(); // an element with child elements: not one Terminal reads
                    }
                }
            }
            if (ToEntry(fields) is { } e) list.Add(e);
        }
        return list;
    }

    private static string? Key(string ns, string local)
    {
        if (ns.Length == 0) return local is "link" or "description" or "title" ? local : null;
        if (ns.Contains(Lb, StringComparison.OrdinalIgnoreCase)) return "lb:" + local;
        if (ns.Contains(Tmdb, StringComparison.OrdinalIgnoreCase)) return "tmdb:" + local;
        return null;
    }

    private static LetterboxdEntry? ToEntry(Dictionary<string, string> f)
    {
        if (f.ContainsKey("tmdb:tvId")) return null;
        if (!f.TryGetValue("tmdb:movieId", out var idText) || !int.TryParse(idText.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var id)
            || !LetterboxdValues.ValidTmdb(id)) return null;
        var title = LetterboxdValues.Text(f.GetValueOrDefault("lb:filmTitle"), 300);
        if (title is null) return null;
        var description = f.GetValueOrDefault("description");
        return new LetterboxdEntry(id, title,
            LetterboxdValues.Year(f.GetValueOrDefault("lb:filmYear")),
            LetterboxdValues.Date(f.GetValueOrDefault("lb:watchedDate")),
            LetterboxdValues.Rating(f.GetValueOrDefault("lb:memberRating")),
            Review(description),
            LetterboxdValues.YesNo(f.GetValueOrDefault("lb:rewatch")),
            LetterboxdValues.YesNo(f.GetValueOrDefault("lb:memberLike")),
            LetterboxdValues.Url(f.GetValueOrDefault("link")),
            "rss",
            Poster(description));
    }

    [GeneratedRegex("""<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']""", RegexOptions.IgnoreCase)]
    private static partial Regex ImgSrc();

    [GeneratedRegex("""<p>\s*<img\b[^>]*>\s*</p>""", RegexOptions.IgnoreCase)]
    private static partial Regex PosterParagraph();

    [GeneratedRegex("""<br\s*/?>""", RegexOptions.IgnoreCase)]
    private static partial Regex Br();

    [GeneratedRegex("""</p\s*>""", RegexOptions.IgnoreCase)]
    private static partial Regex ParagraphEnd();

    [GeneratedRegex("""<[^>]+>""")]
    private static partial Regex Tag();

    [GeneratedRegex("""\n{3,}""")]
    private static partial Regex ManyNewlines();

    [GeneratedRegex("""^Watched on \w+ \w+ \d{1,2}, \d{4}\.?$""")]
    private static partial Regex WatchedOn();

    /// <summary>The poster image of the description, as an https URL, or null.</summary>
    public static string? Poster(string? html) =>
        html is not null && ImgSrc().Match(html) is { Success: true } m ? DiscoverMap.Https(WebUtility.HtmlDecode(m.Groups[1].Value)) : null;

    /// <summary>
    /// The review text of an item description: poster paragraph removed, paragraphs and line breaks as newlines,
    /// other tags dropped, entities decoded. Null when only the "Watched on ..." placeholder (or the spoiler note) is left.
    /// </summary>
    public static string? Review(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return null;
        var s = PosterParagraph().Replace(html, "");
        s = Br().Replace(s, "\n");
        s = ParagraphEnd().Replace(s, "\n\n");
        s = Tag().Replace(s, "");
        s = WebUtility.HtmlDecode(s).Replace("\r\n", "\n").Replace(' ', ' ');
        var lines = s.Split('\n').Select(l => l.Trim()).ToList();
        s = ManyNewlines().Replace(string.Join('\n', lines), "\n\n").Trim();
        if (s.StartsWith("This review may contain spoilers.", StringComparison.Ordinal)) s = s["This review may contain spoilers.".Length..].Trim();
        if (s.Length == 0 || WatchedOn().IsMatch(s)) return null;
        return LetterboxdValues.Text(s, 20000);
    }
}

/// <summary>A small RFC 4180 CSV reader and writer (quoted fields, doubled quotes, commas and newlines inside quotes).</summary>
public static class Csv
{
    public static List<List<string>> Parse(string text)
    {
        var rows = new List<List<string>>();
        var row = new List<string>();
        var field = new StringBuilder();
        var quoted = false;
        var fieldStarted = false;
        var i = text.Length > 0 && text[0] == '﻿' ? 1 : 0;
        for (; i < text.Length; i++)
        {
            var c = text[i];
            if (quoted)
            {
                if (c == '"')
                {
                    if (i + 1 < text.Length && text[i + 1] == '"') { field.Append('"'); i++; }
                    else quoted = false;
                }
                else if (c != '\r' || i + 1 >= text.Length || text[i + 1] != '\n') field.Append(c); // CRLF inside quotes -> LF
                continue;
            }
            switch (c)
            {
                case '"' when field.Length == 0:
                    quoted = true;
                    fieldStarted = true;
                    break;
                case ',':
                    row.Add(field.ToString());
                    field.Clear();
                    fieldStarted = true;
                    break;
                case '\r':
                    break;
                case '\n':
                    if (fieldStarted || field.Length > 0 || row.Count > 0) { row.Add(field.ToString()); rows.Add(row); }
                    row = [];
                    field.Clear();
                    fieldStarted = false;
                    break;
                default:
                    field.Append(c);
                    fieldStarted = true;
                    break;
            }
        }
        if (fieldStarted || field.Length > 0 || row.Count > 0) { row.Add(field.ToString()); rows.Add(row); }
        return rows;
    }

    /// <summary>A field quoted when it holds a comma, quote or newline.</summary>
    public static string Field(string? s)
    {
        s ??= "";
        return s.IndexOfAny([',', '"', '\r', '\n']) >= 0 ? "\"" + s.Replace("\"", "\"\"") + "\"" : s;
    }

    /// <summary>Rows as dictionaries by header name (case-insensitive). Missing cells read as empty.</summary>
    public static List<Dictionary<string, string>> Records(string text)
    {
        var rows = Parse(text);
        if (rows.Count == 0) return [];
        var header = rows[0].Select(h => h.Trim()).ToList();
        var list = new List<Dictionary<string, string>>();
        foreach (var row in rows.Skip(1))
        {
            var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < header.Count; i++) d.TryAdd(header[i], i < row.Count ? row[i] : "");
            list.Add(d);
        }
        return list;
    }
}

/// <summary>Reads a Letterboxd data export zip (diary, watched, ratings, reviews, likes/films) into one record per film.</summary>
public static class LetterboxdExport
{
    public const long MaxZipBytes = 20 * 1024 * 1024;
    private const long MaxCsvBytes = 64 * 1024 * 1024;

    /// <exception cref="InvalidDataException">Not a zip, or no Letterboxd CSV in it.</exception>
    public static List<LetterboxdFilm> Read(Stream zip)
    {
        using var archive = new ZipArchive(zip, ZipArchiveMode.Read, leaveOpen: true);
        var files = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var e in archive.Entries)
        {
            var name = Known(e.FullName);
            if (name is null || files.ContainsKey(name)) continue;
            if (e.Length > MaxCsvBytes) throw new InvalidDataException($"{e.FullName} is too large");
            using var s = e.Open();
            using var reader = new StreamReader(s, Encoding.UTF8);
            files[name] = reader.ReadToEnd();
        }
        if (files.Count == 0) throw new InvalidDataException("no Letterboxd CSV files (diary.csv, watched.csv...) in the zip");
        return Merge(
            Records(files, "diary.csv"), Records(files, "watched.csv"), Records(files, "ratings.csv"),
            Records(files, "reviews.csv"), Records(files, "likes/films.csv"));
    }

    private static List<Dictionary<string, string>> Records(Dictionary<string, string> files, string name) =>
        files.TryGetValue(name, out var text) ? Csv.Records(text) : [];

    /// <summary>The canonical name of a zip entry Terminal reads (export root or one folder down), else null.</summary>
    public static string? Known(string fullName)
    {
        var parts = fullName.Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries).ToList();
        if (parts.Count == 0) return null;
        if (parts.Any(p => p.Equals("deleted", StringComparison.OrdinalIgnoreCase) || p.Equals("orphaned", StringComparison.OrdinalIgnoreCase) || p == "..")) return null;
        foreach (var known in new[] { "diary.csv", "watched.csv", "ratings.csv", "reviews.csv" })
            if (parts[^1].Equals(known, StringComparison.OrdinalIgnoreCase) && parts.Count <= 2) return known;
        if (parts.Count is >= 2 and <= 3 && parts[^1].Equals("films.csv", StringComparison.OrdinalIgnoreCase)
            && parts[^2].Equals("likes", StringComparison.OrdinalIgnoreCase)) return "likes/films.csv";
        return null;
    }

    /// <summary>
    /// One film per normalized name + year. Watched date: the newest diary/review "Watched Date", else the row's "Date".
    /// Rating: ratings.csv (the current one), else the newest diary/review row with one. Review: the newest non-empty.
    /// Rewatch: of the newest diary row. Liked: in likes/films.csv. URI: watched/ratings/likes (film URIs) first.
    /// </summary>
    public static List<LetterboxdFilm> Merge(List<Dictionary<string, string>> diary, List<Dictionary<string, string>> watched,
        List<Dictionary<string, string>> ratings, List<Dictionary<string, string>> reviews, List<Dictionary<string, string>> likes)
    {
        var films = new Dictionary<string, LetterboxdFilm>();
        var order = new List<string>();

        LetterboxdFilm? Get(Dictionary<string, string> row, out string key)
        {
            var name = LetterboxdValues.Text(row.GetValueOrDefault("Name"), 300);
            var year = LetterboxdValues.Year(row.GetValueOrDefault("Year"));
            key = name is null ? "" : LetterboxdMatch.Normalize(name) + "|" + year;
            if (name is null) return null;
            if (!films.TryGetValue(key, out var f))
            {
                f = new LetterboxdFilm(name, year, null, null, null, null, false, false);
                films[key] = f;
                order.Add(key);
            }
            return f;
        }

        static string? Watched(Dictionary<string, string> row) =>
            LetterboxdValues.Date(row.GetValueOrDefault("Watched Date")) ?? LetterboxdValues.Date(row.GetValueOrDefault("Date"));
        static string? Uri(Dictionary<string, string> row) => LetterboxdValues.Url(row.GetValueOrDefault("Letterboxd URI"));
        static bool Newer(string? a, string? b) => b is null || (a is not null && string.CompareOrdinal(a, b) >= 0);

        // Film URIs first, so diary/review entry URIs only fill gaps.
        foreach (var row in watched.Concat(ratings).Concat(likes))
        {
            if (Get(row, out var key) is not { } f) continue;
            films[key] = f with { LetterboxdUri = f.LetterboxdUri ?? Uri(row) };
        }
        foreach (var row in watched)
        {
            if (Get(row, out var key) is not { } f) continue;
            if (f.WatchedDate is null) films[key] = f with { WatchedDate = Watched(row) };
        }
        // Diary and reviews: the newest row decides the date and rewatch flag. Watched.csv's "Date" (when it was marked)
        // only stands in when there is no diary row at all.
        var hasDiary = new HashSet<string>();
        foreach (var row in diary.Concat(reviews))
        {
            if (Get(row, out var key) is not { } f) continue;
            var date = Watched(row);
            var first = hasDiary.Add(key);
            var newer = first || Newer(date, f.WatchedDate);
            var review = LetterboxdValues.Text(row.GetValueOrDefault("Review"), 20000);
            var rating = LetterboxdValues.Rating(row.GetValueOrDefault("Rating"));
            f = f with
            {
                LetterboxdUri = f.LetterboxdUri ?? Uri(row),
                WatchedDate = newer ? date ?? f.WatchedDate : f.WatchedDate,
                Rewatch = newer ? LetterboxdValues.YesNo(row.GetValueOrDefault("Rewatch")) : f.Rewatch,
                Review = review is not null && (newer || f.Review is null) ? review : f.Review,
                Rating = rating is not null && (newer || f.Rating is null) ? rating : f.Rating,
            };
            films[key] = f;
        }
        foreach (var row in ratings)
        {
            if (Get(row, out var key) is not { } f) continue;
            if (LetterboxdValues.Rating(row.GetValueOrDefault("Rating")) is { } r) films[key] = f with { Rating = r };
        }
        foreach (var row in likes)
        {
            if (Get(row, out var key) is not { } f) continue;
            films[key] = f with { Liked = true };
        }
        return order.Select(k => films[k]).ToList();
    }
}

/// <summary>Title matching (export films to Jellyfin movies or TMDB results) and the per-film merge rule.</summary>
public static class LetterboxdMatch
{
    /// <summary>Lowercase, common Latin accents folded, &amp; as "and", punctuation dropped, spaces collapsed.</summary>
    public static string Normalize(string s)
    {
        var sb = new StringBuilder(s.Length);
        var space = false;
        foreach (var raw in s.Trim().ToLowerInvariant())
        {
            var c = Fold(raw);
            if (c == '&') { if (sb.Length > 0) sb.Append(' '); sb.Append("and"); space = true; continue; }
            if (char.IsLetterOrDigit(c)) { if (space && sb.Length > 0) sb.Append(' '); sb.Append(c); space = false; }
            else if (c is ' ' or '-' or '/' or ':' or '\t' or '_' or '.' or ',' or ';') space = true;
            // Apostrophes and other punctuation vanish ("Schindler's" = "schindlers").
        }
        return sb.ToString();
    }

    private const string Accented = "àáâãäåāăąçćčďèéêëēėęěìíîïīįłñńňòóôõöøōőřśšşťùúûüūůűųýÿžźż";
    private const string Plain = "aaaaaaaaacccdeeeeeeeeiiiiiilnnnoooooooorsssstuuuuuuuuyyzzz";

    private static char Fold(char c)
    {
        var i = Accented.IndexOf(c);
        return i >= 0 ? Plain[i] : c switch { 'ß' => 's', 'æ' => 'a', 'œ' => 'o', '’' or '‘' => '\'', _ => c };
    }

    private static bool YearClose(int? a, int? b) => a is null || b is null || Math.Abs(a.Value - b.Value) <= 1;
    private static int YearDistance(int? a, int? b) => a is null || b is null ? 1 : Math.Abs(a.Value - b.Value);

    /// <summary>The library movie with the same normalized Name or OriginalTitle and a year within one, exact year first.</summary>
    public static JfItem? InLibrary(string name, int? year, IEnumerable<JfItem> movies)
    {
        var n = Normalize(name);
        if (n.Length == 0) return null;
        return movies
            .Where(m => m.Provider("Tmdb") is not null && YearClose(m.ProductionYear, year)
                        && ((m.Name is { } a && Normalize(a) == n) || (m.OriginalTitle is { } o && Normalize(o) == n)))
            .OrderBy(m => YearDistance(m.ProductionYear, year))
            .FirstOrDefault();
    }

    /// <summary>
    /// The TMDB search result to take: an exact normalized title (or original title) with a year within one, exact year
    /// first; else the first result of exactly that year. Null when nothing fits.
    /// </summary>
    public static TmdbMovieHit? PickTmdb(string name, int? year, IReadOnlyList<TmdbMovieHit> results)
    {
        var n = Normalize(name);
        var exact = results
            .Where(r => r.Id > 0 && YearClose(r.Year, year)
                        && ((r.Title is { } t && Normalize(t) == n) || (r.OriginalTitle is { } o && Normalize(o) == n)))
            .OrderBy(r => YearDistance(r.Year, year))
            .FirstOrDefault();
        if (exact is not null) return exact;
        return year is null ? null : results.FirstOrDefault(r => r.Id > 0 && r.Year == year);
    }

    /// <summary>
    /// Merges a new sighting of a film into the stored one: the newer watched date (ties go to the incoming one) decides
    /// date, rewatch, title, year, source and URI; a non-empty rating or review is never replaced by an empty one; liked
    /// sticks. JellyfinId and MarkedAt are kept.
    /// </summary>
    public static LetterboxdEntry Merge(LetterboxdEntry? existing, LetterboxdEntry incoming)
    {
        if (existing is null) return incoming;
        var incomingNewer = incoming.WatchedDate is not null && (existing.WatchedDate is null || string.CompareOrdinal(incoming.WatchedDate, existing.WatchedDate) >= 0)
                            || (incoming.WatchedDate is null && existing.WatchedDate is null);
        var (main, other) = incomingNewer ? (incoming, existing) : (existing, incoming);
        return main with
        {
            Rating = main.Rating ?? other.Rating,
            Review = main.Review ?? other.Review,
            Liked = existing.Liked || incoming.Liked,
            LetterboxdUri = main.LetterboxdUri ?? other.LetterboxdUri,
            PosterUrl = main.PosterUrl ?? other.PosterUrl,
            Year = main.Year ?? other.Year,
            JellyfinId = existing.JellyfinId,
            MarkedAt = existing.MarkedAt,
        };
    }
}

/// <summary>One library movie to mark played for a Letterboxd entry.</summary>
public sealed record LetterboxdMark(LetterboxdEntry Entry, JfItem Item);

/// <summary>What one apply pass does.</summary>
public sealed record LetterboxdPlan(List<LetterboxdMark> Marks, List<(int TmdbId, string JellyfinId)> AlreadyPlayed,
    List<LetterboxdEntry> Dismiss, int NotInLibrary, int SkippedAddedLater);

/// <summary>Pure planner of the apply step (entries + the owner's Jellyfin movies -> actions). Never un-marks anything.</summary>
public static class LetterboxdPlanner
{
    /// <param name="requireInLibraryWhenWatched">
    /// The periodic RSS sync passes true: a movie is only marked when it was already in the library on the watched date
    /// (DateCreated, one day of slack). A film logged years ago and downloaded later to rewatch is then not marked with
    /// the old date, which would make auto-remove delete it at once. The explicit export import passes false.
    /// </param>
    public static LetterboxdPlan Plan(IEnumerable<LetterboxdEntry> entries, IEnumerable<JfItem> movies,
        IReadOnlySet<(string Kind, int TmdbId)> dismissed, bool requireInLibraryWhenWatched)
    {
        var byTmdb = new Dictionary<int, List<JfItem>>();
        foreach (var m in movies)
        {
            if (m.Type is not (null or "Movie")) continue;
            if (!int.TryParse(m.Provider("Tmdb"), NumberStyles.None, CultureInfo.InvariantCulture, out var id)) continue;
            if (!byTmdb.TryGetValue(id, out var l)) byTmdb[id] = l = [];
            l.Add(m);
        }
        var marks = new List<LetterboxdMark>();
        var played = new List<(int, string)>();
        var dismiss = new List<LetterboxdEntry>();
        int notInLibrary = 0, skipped = 0;
        foreach (var e in entries)
        {
            if (!dismissed.Contains(("movie", e.TmdbId))) dismiss.Add(e);
            if (!byTmdb.TryGetValue(e.TmdbId, out var items)) { notInLibrary++; continue; }
            foreach (var item in items)
            {
                if (item.UserData?.Played == true) { played.Add((e.TmdbId, item.Id)); continue; }
                // Marked once already and unplayed now: the owner un-marked it (to rewatch); leave it.
                if (e.MarkedAt is not null && e.JellyfinId == item.Id) continue;
                if (requireInLibraryWhenWatched && e.WatchedDate is { } w && item.DateCreated is { } created
                    && DateOnly.Parse(w, CultureInfo.InvariantCulture).ToDateTime(TimeOnly.MaxValue) < created.UtcDateTime.AddDays(-1))
                {
                    skipped++;
                    continue;
                }
                marks.Add(new LetterboxdMark(e, item));
            }
        }
        return new LetterboxdPlan(marks, played, dismiss, notInLibrary, skipped);
    }

    /// <summary>The played date sent to Jellyfin for a watched date: noon UTC that day (null = now).</summary>
    public static DateTimeOffset? PlayedAt(string? watchedDate) =>
        LetterboxdValues.Date(watchedDate) is { } d
            ? new DateTimeOffset(DateOnly.Parse(d, CultureInfo.InvariantCulture).ToDateTime(new TimeOnly(12, 0)), TimeSpan.Zero)
            : null;
}
