using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Terminal.Server;

/// <summary>Letterboxd sync storage: entries, unmatched export films, and its settings in the settings table.</summary>
public sealed partial class Store
{
    private static void CreateLetterboxdTables(SqliteConnection c)
    {
        Exec(c, "CREATE TABLE IF NOT EXISTS letterboxd_entries(tmdb_id INTEGER PRIMARY KEY, title TEXT NOT NULL, year INTEGER, watched_date TEXT, rating REAL, review TEXT, rewatch INTEGER NOT NULL, liked INTEGER NOT NULL, letterboxd_uri TEXT, source TEXT NOT NULL, poster_url TEXT, jellyfin_id TEXT, marked_at INTEGER, updated_at INTEGER NOT NULL)");
        Exec(c, "CREATE TABLE IF NOT EXISTS letterboxd_unmatched(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, year INTEGER, letterboxd_uri TEXT, watched_date TEXT, rating REAL, reason TEXT NOT NULL)");
    }

    private const string EntryColumns = "tmdb_id, title, year, watched_date, rating, review, rewatch, liked, letterboxd_uri, source, poster_url, jellyfin_id, marked_at";

    private static LetterboxdEntry ReadEntry(SqliteDataReader r) => new(
        r.GetInt32(0), r.GetString(1), r.IsDBNull(2) ? null : r.GetInt32(2), r.IsDBNull(3) ? null : r.GetString(3),
        r.IsDBNull(4) ? null : r.GetDouble(4), r.IsDBNull(5) ? null : r.GetString(5), r.GetInt32(6) != 0, r.GetInt32(7) != 0,
        r.IsDBNull(8) ? null : r.GetString(8), r.GetString(9), r.IsDBNull(10) ? null : r.GetString(10),
        r.IsDBNull(11) ? null : r.GetString(11), r.IsDBNull(12) ? null : Iso.Format(DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(12))));

    public List<LetterboxdEntry> GetLetterboxdEntries()
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = $"SELECT {EntryColumns} FROM letterboxd_entries ORDER BY watched_date DESC, tmdb_id";
        using var r = cmd.ExecuteReader();
        var list = new List<LetterboxdEntry>();
        while (r.Read()) list.Add(ReadEntry(r));
        return list;
    }

    public LetterboxdEntry? GetLetterboxdEntry(int tmdbId)
    {
        using var c = Open();
        return GetEntry(c, null, tmdbId);
    }

    private static LetterboxdEntry? GetEntry(SqliteConnection c, SqliteTransaction? tx, int tmdbId)
    {
        using var cmd = c.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = $"SELECT {EntryColumns} FROM letterboxd_entries WHERE tmdb_id = $t";
        cmd.Parameters.AddWithValue("$t", tmdbId);
        using var r = cmd.ExecuteReader();
        return r.Read() ? ReadEntry(r) : null;
    }

    /// <summary>Merges each incoming entry into the stored one (<see cref="LetterboxdMatch.Merge"/>). Returns (added, updated).</summary>
    public (int Added, int Updated) UpsertLetterboxdEntries(IEnumerable<LetterboxdEntry> incoming)
    {
        using var c = Open();
        using var tx = c.BeginTransaction();
        int added = 0, updated = 0;
        foreach (var e in incoming)
        {
            if (!LetterboxdValues.ValidTmdb(e.TmdbId)) continue;
            var existing = GetEntry(c, tx, e.TmdbId);
            var merged = LetterboxdMatch.Merge(existing, e);
            if (existing is not null && merged == existing) continue;
            if (existing is null) added++; else updated++;
            using var cmd = c.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "INSERT INTO letterboxd_entries(tmdb_id, title, year, watched_date, rating, review, rewatch, liked, letterboxd_uri, source, poster_url, updated_at) " +
                              "VALUES($t, $ti, $y, $w, $ra, $re, $rw, $l, $u, $s, $p, $at) ON CONFLICT(tmdb_id) DO UPDATE SET title=$ti, year=$y, watched_date=$w, " +
                              "rating=$ra, review=$re, rewatch=$rw, liked=$l, letterboxd_uri=$u, source=$s, poster_url=$p, updated_at=$at";
            cmd.Parameters.AddWithValue("$t", merged.TmdbId);
            cmd.Parameters.AddWithValue("$ti", merged.Title);
            cmd.Parameters.AddWithValue("$y", (object?)merged.Year ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$w", (object?)merged.WatchedDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$ra", (object?)merged.Rating ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$re", (object?)merged.Review ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$rw", merged.Rewatch ? 1 : 0);
            cmd.Parameters.AddWithValue("$l", merged.Liked ? 1 : 0);
            cmd.Parameters.AddWithValue("$u", (object?)merged.LetterboxdUri ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$s", merged.Source);
            cmd.Parameters.AddWithValue("$p", (object?)merged.PosterUrl ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToUnixTimeSeconds());
            cmd.ExecuteNonQuery();
        }
        tx.Commit();
        return (added, updated);
    }

    /// <summary>Records the library movie of an entry; markedAt is set only when Terminal marked it played.</summary>
    public void SetLetterboxdJellyfin(int tmdbId, string jellyfinId, DateTimeOffset? markedAt)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = markedAt is null
            ? "UPDATE letterboxd_entries SET jellyfin_id = $j WHERE tmdb_id = $t"
            : "UPDATE letterboxd_entries SET jellyfin_id = $j, marked_at = $m WHERE tmdb_id = $t";
        cmd.Parameters.AddWithValue("$t", tmdbId);
        cmd.Parameters.AddWithValue("$j", jellyfinId);
        if (markedAt is { } m) cmd.Parameters.AddWithValue("$m", m.ToUnixTimeSeconds());
        cmd.ExecuteNonQuery();
    }

    public (int Total, int FromRss, int FromExport, int Marked) LetterboxdCounts()
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*), COALESCE(SUM(source = 'rss'), 0), COALESCE(SUM(source = 'export'), 0), COALESCE(SUM(marked_at IS NOT NULL), 0) FROM letterboxd_entries";
        using var r = cmd.ExecuteReader();
        r.Read();
        return (r.GetInt32(0), r.GetInt32(1), r.GetInt32(2), r.GetInt32(3));
    }

    // ---- Unmatched export films ----

    /// <summary>Replaces the list (each import reports its own unmatched films).</summary>
    public void ReplaceLetterboxdUnmatched(IEnumerable<LetterboxdUnmatched> list)
    {
        using var c = Open();
        using var tx = c.BeginTransaction();
        using (var del = c.CreateCommand())
        {
            del.Transaction = tx;
            del.CommandText = "DELETE FROM letterboxd_unmatched";
            del.ExecuteNonQuery();
        }
        foreach (var u in list)
        {
            using var cmd = c.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "INSERT INTO letterboxd_unmatched(name, year, letterboxd_uri, watched_date, rating, reason) VALUES($n, $y, $u, $w, $r, $re)";
            cmd.Parameters.AddWithValue("$n", u.Name);
            cmd.Parameters.AddWithValue("$y", (object?)u.Year ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$u", (object?)u.LetterboxdUri ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$w", (object?)u.WatchedDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$r", (object?)u.Rating ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$re", u.Reason);
            cmd.ExecuteNonQuery();
        }
        tx.Commit();
    }

    public List<LetterboxdUnmatched> GetLetterboxdUnmatched()
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT name, year, letterboxd_uri, watched_date, rating, reason FROM letterboxd_unmatched ORDER BY name, year";
        using var r = cmd.ExecuteReader();
        var list = new List<LetterboxdUnmatched>();
        while (r.Read())
            list.Add(new LetterboxdUnmatched(r.GetString(0), r.IsDBNull(1) ? null : r.GetInt32(1), r.IsDBNull(2) ? null : r.GetString(2),
                r.IsDBNull(3) ? null : r.GetString(3), r.IsDBNull(4) ? null : r.GetDouble(4), r.GetString(5)));
        return list;
    }

    public void ClearLetterboxdUnmatched() => ReplaceLetterboxdUnmatched([]);

    // ---- Settings (keys in the settings table; TerminalSettings ignores them) ----

    private string? GetSetting(string key)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT value FROM settings WHERE key = $k";
        cmd.Parameters.AddWithValue("$k", key);
        return cmd.ExecuteScalar() as string;
    }

    private void SetSetting(string key, string value)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO settings(key, value) VALUES($k, $v) ON CONFLICT(key) DO UPDATE SET value=$v";
        cmd.Parameters.AddWithValue("$k", key);
        cmd.Parameters.AddWithValue("$v", value);
        cmd.ExecuteNonQuery();
    }

    public LetterboxdSettings GetLetterboxdSettings()
    {
        var user = GetSetting("letterboxdUser");
        return new LetterboxdSettings(LetterboxdValues.ValidUser(user) ? user! : "", GetSetting("letterboxdEnabled") == "1");
    }

    public void SetLetterboxdSettings(LetterboxdSettings s)
    {
        SetSetting("letterboxdUser", s.LetterboxdUser);
        SetSetting("letterboxdEnabled", s.LetterboxdEnabled ? "1" : "0");
    }

    public LetterboxdLastSync? GetLetterboxdLastSync()
    {
        var json = GetSetting("letterboxdLastSync");
        if (string.IsNullOrEmpty(json)) return null;
        try { return JsonSerializer.Deserialize(json, LetterboxdJson.Default.LetterboxdLastSync); }
        catch (JsonException) { return null; }
    }

    public void SetLetterboxdLastSync(LetterboxdLastSync s) =>
        SetSetting("letterboxdLastSync", JsonSerializer.Serialize(s, LetterboxdJson.Default.LetterboxdLastSync));
}
