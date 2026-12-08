using Microsoft.Data.Sqlite;

namespace Terminal.Server;

/// <summary>SQLite storage. One pooled connection per operation; every statement is parameterised.</summary>
public sealed partial class Store
{
    private readonly string _connectionString;

    public const string DbName = "terminal.db";
    /// <summary>The database name from when the app was called Reel; renamed on first start.</summary>
    public const string LegacyDbName = "reel.db";
    private static readonly string[] SqliteSuffixes = ["", "-wal", "-shm"];

    public Store(string dataDir)
    {
        Directory.CreateDirectory(dataDir);
        // Before any connection exists, so no handle of this process holds the old files.
        MigrateLegacyDb(dataDir);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(dataDir, DbName),
            Pooling = true,
        }.ToString();

        using var c = Open();
        Exec(c, "PRAGMA journal_mode=WAL");
        Exec(c, "CREATE TABLE IF NOT EXISTS season_skip(season_id TEXT NOT NULL, kind TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(season_id, kind))");
        Exec(c, "CREATE TABLE IF NOT EXISTS item_skip(item_id TEXT NOT NULL, kind TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(item_id, kind))");
        Exec(c, "CREATE TABLE IF NOT EXISTS library_prefs(user_id TEXT NOT NULL, library_id TEXT NOT NULL, audio TEXT NOT NULL, subtitles TEXT NOT NULL, PRIMARY KEY(user_id, library_id))");
        Exec(c, "CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
        Exec(c, "CREATE TABLE IF NOT EXISTS hidden(user_id TEXT NOT NULL, item_id TEXT NOT NULL, hidden_at INTEGER NOT NULL, PRIMARY KEY(user_id, item_id))");
        Exec(c, "CREATE TABLE IF NOT EXISTS discover_dismissed(user_id TEXT NOT NULL, kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, reason TEXT NOT NULL, title TEXT NOT NULL, year INTEGER, poster_url TEXT, anime INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(user_id, kind, tmdb_id))");
        Exec(c, "CREATE TABLE IF NOT EXISTS keep(item_id TEXT PRIMARY KEY, kept_by TEXT NOT NULL, kept_at INTEGER NOT NULL)");
        Exec(c, "CREATE TABLE IF NOT EXISTS removal_log(id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, removed_at INTEGER NOT NULL, reason TEXT NOT NULL, removed_by TEXT NOT NULL)");
        CreateLetterboxdTables(c); // Store.Letterboxd.cs
        CreateTitleTables(c); // Store.Titles.cs
    }

    /// <summary>
    /// Renames reel.db (with its -wal and -shm files) to terminal.db when only the old one exists.
    /// All or nothing: if a file cannot be moved (another process still has it open), the ones
    /// already moved go back and start-up fails, rather than starting on an empty database.
    /// Returns true when it moved the database.
    /// </summary>
    public static bool MigrateLegacyDb(string dataDir)
    {
        var target = Path.Combine(dataDir, DbName);
        var legacy = Path.Combine(dataDir, LegacyDbName);
        if (File.Exists(target) || !File.Exists(legacy)) return false;

        var moved = new List<(string From, string To)>();
        try
        {
            foreach (var suffix in SqliteSuffixes)
            {
                var from = legacy + suffix;
                if (!File.Exists(from)) continue;
                var to = target + suffix;
                if (File.Exists(to)) File.Delete(to); // a stray -wal/-shm without its database
                File.Move(from, to);
                moved.Add((from, to));
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            foreach (var (from, to) in Enumerable.Reverse(moved))
            {
                try { File.Move(to, from); } catch (IOException) { /* leave it; the message says what happened */ }
            }
            throw new InvalidOperationException(
                $"Could not rename {legacy} to {target} (is an older server still running on this data folder?): {e.Message}", e);
        }
        return true;
    }

    private SqliteConnection Open()
    {
        var c = new SqliteConnection(_connectionString);
        c.Open();
        return c;
    }

    private static void Exec(SqliteConnection c, string sql)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = sql;
        cmd.ExecuteNonQuery();
    }

    // Table names below are fixed literals chosen by the code, never user input.
    private static string Table(bool season) => season ? "season_skip" : "item_skip";
    private static string IdCol(bool season) => season ? "season_id" : "item_id";

    public SkipSet GetSkip(bool season, string id)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = $"SELECT kind, a, b FROM {Table(season)} WHERE {IdCol(season)} = $id";
        cmd.Parameters.AddWithValue("$id", id);
        using var r = cmd.ExecuteReader();
        Mark? intro = null, credits = null;
        while (r.Read())
        {
            var mark = new Mark(r.GetInt32(1), r.GetInt32(2));
            if (r.GetString(0) == "intro") intro = mark; else credits = mark;
        }
        return new SkipSet(intro, credits);
    }

    public void SetSkip(bool season, string id, string kind, int a, int b, string userId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = $"INSERT INTO {Table(season)}({IdCol(season)}, kind, a, b, updated_by, updated_at) VALUES($id, $kind, $a, $b, $by, $at) " +
                          $"ON CONFLICT({IdCol(season)}, kind) DO UPDATE SET a=$a, b=$b, updated_by=$by, updated_at=$at";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.Parameters.AddWithValue("$kind", kind);
        cmd.Parameters.AddWithValue("$a", a);
        cmd.Parameters.AddWithValue("$b", b);
        cmd.Parameters.AddWithValue("$by", userId);
        cmd.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        cmd.ExecuteNonQuery();
    }

    public void DeleteSkip(bool season, string id, string kind)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = $"DELETE FROM {Table(season)} WHERE {IdCol(season)} = $id AND kind = $kind";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.Parameters.AddWithValue("$kind", kind);
        cmd.ExecuteNonQuery();
    }

    public Dictionary<string, LibraryPref> GetPrefs(string userId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT library_id, audio, subtitles FROM library_prefs WHERE user_id = $u";
        cmd.Parameters.AddWithValue("$u", userId);
        using var r = cmd.ExecuteReader();
        var result = new Dictionary<string, LibraryPref>();
        while (r.Read()) result[r.GetString(0)] = new LibraryPref(r.GetString(1), r.GetString(2));
        return result;
    }

    public void SetPref(string userId, string libraryId, string audio, string subtitles)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO library_prefs(user_id, library_id, audio, subtitles) VALUES($u, $l, $a, $s) " +
                          "ON CONFLICT(user_id, library_id) DO UPDATE SET audio=$a, subtitles=$s";
        cmd.Parameters.AddWithValue("$u", userId);
        cmd.Parameters.AddWithValue("$l", libraryId);
        cmd.Parameters.AddWithValue("$a", audio);
        cmd.Parameters.AddWithValue("$s", subtitles);
        cmd.ExecuteNonQuery();
    }

    // ---- Global settings (key/value) ----

    public TerminalSettings GetSettings()
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT key, value FROM settings";
        using var r = cmd.ExecuteReader();
        var s = TerminalSettings.Default;
        while (r.Read())
        {
            var v = r.GetString(1);
            s = r.GetString(0) switch
            {
                "autoRemoveEnabled" => s with { AutoRemoveEnabled = v == "1" },
                "autoRemoveDays" when int.TryParse(v, out var d) && d is >= 1 and <= 365 => s with { AutoRemoveDays = d },
                "ownerUserId" => s with { OwnerUserId = v.Length == 0 ? null : v },
                "trailerQuality" when v is "2160" or "1080" or "720" or "low" => s with { TrailerQuality = v },
                "seriesMonitor" when v is "all" or "first" or "latest" => s with { SeriesMonitor = v },
                "movieProfileId" => s with { MovieProfileId = PositiveInt(v) },
                "seriesProfileId" => s with { SeriesProfileId = PositiveInt(v) },
                "movieRootFolder" => s with { MovieRootFolder = v.Length == 0 ? null : v },
                "seriesRootFolder" => s with { SeriesRootFolder = v.Length == 0 ? null : v },
                "streamingServices" => s with { StreamingServices = ParseIdCsv(v) },
                _ => s,
            };
        }
        return s;
    }

    private static int? PositiveInt(string v) =>
        int.TryParse(v, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var n) && n > 0 ? n : null;

    /// <summary>"8,119" -> [8, 119]: positive ids, each once, at most <see cref="TerminalSettings.MaxStreamingServices"/>; junk is skipped.</summary>
    public static IReadOnlyList<int> ParseIdCsv(string v)
    {
        var ids = v.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Select(PositiveInt).OfType<int>().Distinct().Take(TerminalSettings.MaxStreamingServices).ToList();
        return ids.Count == 0 ? Array.Empty<int>() : ids;
    }

    public void SetSettings(TerminalSettings s)
    {
        using var c = Open();
        using var tx = c.BeginTransaction();
        foreach (var (k, v) in new[]
                 {
                     ("autoRemoveEnabled", s.AutoRemoveEnabled ? "1" : "0"),
                     ("autoRemoveDays", s.AutoRemoveDays.ToString(System.Globalization.CultureInfo.InvariantCulture)),
                     ("ownerUserId", s.OwnerUserId ?? ""),
                     ("trailerQuality", s.TrailerQuality),
                     ("seriesMonitor", s.SeriesMonitor),
                     ("movieProfileId", s.MovieProfileId?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? ""),
                     ("seriesProfileId", s.SeriesProfileId?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? ""),
                     ("movieRootFolder", s.MovieRootFolder ?? ""),
                     ("seriesRootFolder", s.SeriesRootFolder ?? ""),
                     ("streamingServices", string.Join(',', s.StreamingServices.Select(i => i.ToString(System.Globalization.CultureInfo.InvariantCulture)))),
                 })
        {
            using var cmd = c.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "INSERT INTO settings(key, value) VALUES($k, $v) ON CONFLICT(key) DO UPDATE SET value=$v";
            cmd.Parameters.AddWithValue("$k", k);
            cmd.Parameters.AddWithValue("$v", v);
            cmd.ExecuteNonQuery();
        }
        tx.Commit();
    }

    // ---- Hidden from Continue Watching (per user) ----

    public List<HiddenEntry> GetHidden(string userId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT item_id, hidden_at FROM hidden WHERE user_id = $u ORDER BY hidden_at DESC";
        cmd.Parameters.AddWithValue("$u", userId);
        using var r = cmd.ExecuteReader();
        var list = new List<HiddenEntry>();
        while (r.Read()) list.Add(new HiddenEntry(r.GetString(0), Iso.Format(DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(1)))));
        return list;
    }

    public void SetHidden(string userId, string itemId, DateTimeOffset at)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO hidden(user_id, item_id, hidden_at) VALUES($u, $i, $t) ON CONFLICT(user_id, item_id) DO UPDATE SET hidden_at=$t";
        cmd.Parameters.AddWithValue("$u", userId);
        cmd.Parameters.AddWithValue("$i", itemId);
        cmd.Parameters.AddWithValue("$t", at.ToUnixTimeSeconds());
        cmd.ExecuteNonQuery();
    }

    public void DeleteHidden(string userId, string itemId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "DELETE FROM hidden WHERE user_id = $u AND item_id = $i";
        cmd.Parameters.AddWithValue("$u", userId);
        cmd.Parameters.AddWithValue("$i", itemId);
        cmd.ExecuteNonQuery();
    }

    // ---- Dismissed discover titles: "Watched" / "Not interested" (per user) ----

    /// <summary>Upsert: a second dismissal of the same title updates reason, title, poster and time.</summary>
    public void AddDismissed(string userId, DismissedEntry e)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO discover_dismissed(user_id, kind, tmdb_id, reason, title, year, poster_url, anime, at) VALUES($u, $k, $t, $r, $ti, $y, $p, $a, $at) " +
            "ON CONFLICT(user_id, kind, tmdb_id) DO UPDATE SET reason=$r, title=$ti, year=$y, poster_url=$p, anime=$a, at=$at";
        cmd.Parameters.AddWithValue("$u", userId);
        cmd.Parameters.AddWithValue("$k", e.Kind);
        cmd.Parameters.AddWithValue("$t", e.TmdbId);
        cmd.Parameters.AddWithValue("$r", e.Reason);
        cmd.Parameters.AddWithValue("$ti", e.Title);
        cmd.Parameters.AddWithValue("$y", (object?)e.Year ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$p", (object?)e.PosterUrl ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$a", e.Anime ? 1 : 0);
        cmd.Parameters.AddWithValue("$at", DateTimeOffset.TryParse(e.At, out var at) ? at.ToUnixTimeSeconds() : DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        cmd.ExecuteNonQuery();
    }

    public void RemoveDismissed(string userId, string kind, int tmdbId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "DELETE FROM discover_dismissed WHERE user_id = $u AND kind = $k AND tmdb_id = $t";
        cmd.Parameters.AddWithValue("$u", userId);
        cmd.Parameters.AddWithValue("$k", kind);
        cmd.Parameters.AddWithValue("$t", tmdbId);
        cmd.ExecuteNonQuery();
    }

    /// <summary>The user's dismissals, newest first.</summary>
    public List<DismissedEntry> GetDismissed(string userId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT kind, tmdb_id, reason, title, year, poster_url, anime, at FROM discover_dismissed WHERE user_id = $u ORDER BY at DESC, rowid DESC";
        cmd.Parameters.AddWithValue("$u", userId);
        using var r = cmd.ExecuteReader();
        var list = new List<DismissedEntry>();
        while (r.Read())
            list.Add(new DismissedEntry(r.GetString(0), r.GetInt32(1), r.GetString(2), r.GetString(3),
                r.IsDBNull(4) ? null : r.GetInt32(4), r.IsDBNull(5) ? null : r.GetString(5), r.GetInt32(6) != 0,
                Iso.Format(DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(7)))));
        return list;
    }

    /// <summary>Just the (kind, tmdbId) pairs the user dismissed.</summary>
    public HashSet<(string Kind, int TmdbId)> DismissedKeys(string userId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT kind, tmdb_id FROM discover_dismissed WHERE user_id = $u";
        cmd.Parameters.AddWithValue("$u", userId);
        using var r = cmd.ExecuteReader();
        var set = new HashSet<(string, int)>();
        while (r.Read()) set.Add((r.GetString(0), r.GetInt32(1)));
        return set;
    }

    // ---- Keep (exempt from auto-remove; global) ----

    public List<string> GetKeep()
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT item_id FROM keep ORDER BY kept_at";
        using var r = cmd.ExecuteReader();
        var list = new List<string>();
        while (r.Read()) list.Add(r.GetString(0));
        return list;
    }

    public void SetKeep(string itemId, string userId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO keep(item_id, kept_by, kept_at) VALUES($i, $u, $t) ON CONFLICT(item_id) DO NOTHING";
        cmd.Parameters.AddWithValue("$i", itemId);
        cmd.Parameters.AddWithValue("$u", userId);
        cmd.Parameters.AddWithValue("$t", DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        cmd.ExecuteNonQuery();
    }

    public void DeleteKeep(string itemId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "DELETE FROM keep WHERE item_id = $i";
        cmd.Parameters.AddWithValue("$i", itemId);
        cmd.ExecuteNonQuery();
    }

    // ---- Removal log ----

    public void LogRemoval(string itemId, string title, string kind, string reason, string by, DateTimeOffset at)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO removal_log(item_id, title, kind, removed_at, reason, removed_by) VALUES($i, $t, $k, $at, $r, $b)";
        cmd.Parameters.AddWithValue("$i", itemId);
        cmd.Parameters.AddWithValue("$t", title);
        cmd.Parameters.AddWithValue("$k", kind);
        cmd.Parameters.AddWithValue("$at", at.ToUnixTimeSeconds());
        cmd.Parameters.AddWithValue("$r", reason);
        cmd.Parameters.AddWithValue("$b", by);
        cmd.ExecuteNonQuery();
    }

    /// <summary>Newest first.</summary>
    public List<RemovalLogEntry> GetRemovalLog(int limit)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT item_id, title, kind, removed_at, reason, removed_by FROM removal_log ORDER BY id DESC LIMIT $n";
        cmd.Parameters.AddWithValue("$n", limit);
        using var r = cmd.ExecuteReader();
        var list = new List<RemovalLogEntry>();
        while (r.Read())
            list.Add(new RemovalLogEntry(r.GetString(0), r.GetString(1), r.GetString(2),
                Iso.Format(DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(3))), r.GetString(4), r.GetString(5)));
        return list;
    }
}
