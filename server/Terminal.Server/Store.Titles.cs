using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Terminal.Server;

/// <summary>
/// A cached Letterboxd average for a title known by TMDB id. Missing = Letterboxd has no page for it (re-tried after
/// <see cref="LetterboxdRatings.MissingAge"/>); AvgRating 0-5 or null when the page has no average yet.
/// </summary>
public sealed record LetterboxdRatingRow(string? Slug, double? AvgRating, bool Missing, DateTimeOffset FetchedAt);

/// <summary>Per-title caches keyed by (kind movie|series, TMDB id): watch providers and Letterboxd ratings.</summary>
public sealed partial class Store
{
    private static void CreateTitleTables(SqliteConnection c)
    {
        // json = the parsed provider list (TerminalJson List<WatchProvider>), or "null" when TMDB knows none in the region.
        Exec(c, "CREATE TABLE IF NOT EXISTS title_providers(kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, json TEXT NOT NULL, fetched_at INTEGER NOT NULL, PRIMARY KEY(kind, tmdb_id))");
        Exec(c, "CREATE TABLE IF NOT EXISTS letterboxd_ratings(kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, slug TEXT, avg_rating REAL, missing INTEGER NOT NULL, fetched_at INTEGER NOT NULL, PRIMARY KEY(kind, tmdb_id))");
        // TMDB /movie|tv/{id} facts: vote_average (0-10) and original_language, both null when TMDB has none.
        Exec(c, "CREATE TABLE IF NOT EXISTS title_tmdb(kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, vote REAL, language TEXT, fetched_at INTEGER NOT NULL, PRIMARY KEY(kind, tmdb_id))");
    }

    // ---- TMDB facts (rating, original language) ----

    public (bool Known, double? Vote, string? Language, DateTimeOffset FetchedAt) GetTitleTmdb(string kind, int tmdbId, DateTimeOffset freshAfter)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT vote, language, fetched_at FROM title_tmdb WHERE kind = $k AND tmdb_id = $t AND fetched_at >= $f";
        cmd.Parameters.AddWithValue("$k", kind);
        cmd.Parameters.AddWithValue("$t", tmdbId);
        cmd.Parameters.AddWithValue("$f", freshAfter.ToUnixTimeSeconds());
        using var r = cmd.ExecuteReader();
        if (!r.Read()) return (false, null, null, default);
        return (true, r.IsDBNull(0) ? null : r.GetDouble(0), r.IsDBNull(1) ? null : r.GetString(1), DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(2)));
    }

    public void SetTitleTmdb(string kind, int tmdbId, double? vote, string? language, DateTimeOffset at)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO title_tmdb(kind, tmdb_id, vote, language, fetched_at) VALUES($k, $t, $v, $l, $f) " +
                          "ON CONFLICT(kind, tmdb_id) DO UPDATE SET vote=$v, language=$l, fetched_at=$f";
        cmd.Parameters.AddWithValue("$k", kind);
        cmd.Parameters.AddWithValue("$t", tmdbId);
        cmd.Parameters.AddWithValue("$v", (object?)vote ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$l", (object?)language ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$f", at.ToUnixTimeSeconds());
        cmd.ExecuteNonQuery();
    }

    // ---- Watch providers ----

    /// <summary>
    /// The stored providers fetched after <paramref name="freshAfter"/>: (true, list or null, when) when known,
    /// (false, null, default) when not.
    /// </summary>
    public (bool Known, List<WatchProvider>? Providers, DateTimeOffset FetchedAt) GetTitleProviders(string kind, int tmdbId, DateTimeOffset freshAfter)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT json, fetched_at FROM title_providers WHERE kind = $k AND tmdb_id = $t AND fetched_at >= $f";
        cmd.Parameters.AddWithValue("$k", kind);
        cmd.Parameters.AddWithValue("$t", tmdbId);
        cmd.Parameters.AddWithValue("$f", freshAfter.ToUnixTimeSeconds());
        using var r = cmd.ExecuteReader();
        if (!r.Read()) return (false, null, default);
        try { return (true, JsonSerializer.Deserialize(r.GetString(0), TerminalJson.Default.ListWatchProvider), DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(1))); }
        catch (JsonException) { return (false, null, default); }
    }

    public void SetTitleProviders(string kind, int tmdbId, List<WatchProvider>? providers, DateTimeOffset at)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO title_providers(kind, tmdb_id, json, fetched_at) VALUES($k, $t, $j, $f) " +
                          "ON CONFLICT(kind, tmdb_id) DO UPDATE SET json=$j, fetched_at=$f";
        cmd.Parameters.AddWithValue("$k", kind);
        cmd.Parameters.AddWithValue("$t", tmdbId);
        cmd.Parameters.AddWithValue("$j", providers is null ? "null" : JsonSerializer.Serialize(providers, TerminalJson.Default.ListWatchProvider));
        cmd.Parameters.AddWithValue("$f", at.ToUnixTimeSeconds());
        cmd.ExecuteNonQuery();
    }

    // ---- Letterboxd ratings by TMDB id ----

    /// <summary>
    /// The known rating of each title: its letterboxd_ratings row, or (when there is none or it says missing) a scraped
    /// watchlist/list film page with the same TMDB id and type (letterboxd_films). Titles with neither are left out.
    /// </summary>
    public Dictionary<(string Kind, int TmdbId), LetterboxdRatingRow> GetLetterboxdRatings(IEnumerable<(string Kind, int TmdbId)> keys)
    {
        var found = new Dictionary<(string, int), LetterboxdRatingRow>();
        using var c = Open();
        using var own = c.CreateCommand();
        own.CommandText = "SELECT slug, avg_rating, missing, fetched_at FROM letterboxd_ratings WHERE kind = $k AND tmdb_id = $t";
        var ok = own.Parameters.Add("$k", SqliteType.Text);
        var ot = own.Parameters.Add("$t", SqliteType.Integer);
        using var film = c.CreateCommand();
        film.CommandText = "SELECT slug, avg_rating, fetched_at FROM letterboxd_films WHERE tmdb_id = $t AND tmdb_type = $ty ORDER BY fetched_at DESC LIMIT 1";
        var ft = film.Parameters.Add("$t", SqliteType.Integer);
        var fty = film.Parameters.Add("$ty", SqliteType.Text);
        foreach (var key in keys.Distinct())
        {
            LetterboxdRatingRow? row = null;
            ok.Value = key.Kind;
            ot.Value = key.TmdbId;
            using (var r = own.ExecuteReader())
                if (r.Read())
                    row = new LetterboxdRatingRow(r.IsDBNull(0) ? null : r.GetString(0), r.IsDBNull(1) ? null : r.GetDouble(1), r.GetInt32(2) != 0,
                        DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(3)));
            if (row is null or { Missing: true })
            {
                ft.Value = key.TmdbId;
                fty.Value = key.Kind == "series" ? "tv" : "movie";
                using var r = film.ExecuteReader();
                if (r.Read())
                    row = new LetterboxdRatingRow(r.GetString(0), r.IsDBNull(1) ? null : r.GetDouble(1), false, DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(2)));
            }
            if (row is not null) found[key] = row;
        }
        return found;
    }

    public void SetLetterboxdRating(string kind, int tmdbId, LetterboxdRatingRow row)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO letterboxd_ratings(kind, tmdb_id, slug, avg_rating, missing, fetched_at) VALUES($k, $t, $s, $r, $m, $f) " +
                          "ON CONFLICT(kind, tmdb_id) DO UPDATE SET slug=$s, avg_rating=$r, missing=$m, fetched_at=$f";
        cmd.Parameters.AddWithValue("$k", kind);
        cmd.Parameters.AddWithValue("$t", tmdbId);
        cmd.Parameters.AddWithValue("$s", (object?)row.Slug ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$r", (object?)row.AvgRating ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$m", row.Missing ? 1 : 0);
        cmd.Parameters.AddWithValue("$f", row.FetchedAt.ToUnixTimeSeconds());
        cmd.ExecuteNonQuery();
    }
}
