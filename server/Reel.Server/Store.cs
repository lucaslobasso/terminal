using Microsoft.Data.Sqlite;

namespace Reel.Server;

/// <summary>SQLite storage. One pooled connection per operation; every statement is parameterised.</summary>
public sealed class Store
{
    private readonly string _connectionString;

    public Store(string dataDir)
    {
        Directory.CreateDirectory(dataDir);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(dataDir, "reel.db"),
            Pooling = true,
        }.ToString();

        using var c = Open();
        Exec(c, "PRAGMA journal_mode=WAL");
        Exec(c, "CREATE TABLE IF NOT EXISTS season_skip(season_id TEXT NOT NULL, kind TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(season_id, kind))");
        Exec(c, "CREATE TABLE IF NOT EXISTS item_skip(item_id TEXT NOT NULL, kind TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(item_id, kind))");
        Exec(c, "CREATE TABLE IF NOT EXISTS library_prefs(user_id TEXT NOT NULL, library_id TEXT NOT NULL, audio TEXT NOT NULL, subtitles TEXT NOT NULL, PRIMARY KEY(user_id, library_id))");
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
}
