using Microsoft.Data.Sqlite;
using Terminal.Server;

namespace Terminal.Server.Tests;

/// <summary>The data from when the app was called Reel (reel.db) moves to terminal.db on start.</summary>
public sealed class StoreMigrationTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("terminal-migrate-").FullName;

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try { Directory.Delete(_dir, true); } catch { }
    }

    private string P(string name) => Path.Combine(_dir, name);

    /// <summary>A reel.db with one setting, left in WAL mode with its -wal and -shm files on disk.</summary>
    private void MakeLegacyDb(int days)
    {
        var cs = new SqliteConnectionStringBuilder { DataSource = P("reel.db"), Pooling = false }.ToString();
        using (var c = new SqliteConnection(cs))
        {
            c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; " +
                              "CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL); " +
                              $"INSERT INTO settings VALUES('autoRemoveDays', '{days}');";
            cmd.ExecuteNonQuery();
            // Copy the files while the connection is open: closing the last connection
            // checkpoints and deletes the -wal/-shm files, and a real crash would leave them.
            foreach (var s in new[] { "", "-wal", "-shm" }) File.Copy(P("reel.db") + s, P("snap.db") + s);
        }
        foreach (var s in new[] { "", "-wal", "-shm" })
        {
            if (File.Exists(P("reel.db") + s)) File.Delete(P("reel.db") + s);
            File.Move(P("snap.db") + s, P("reel.db") + s);
        }
    }

    [Fact]
    public void Legacy_database_and_its_wal_files_are_renamed_and_used()
    {
        MakeLegacyDb(21);
        Assert.True(File.Exists(P("reel.db-wal")));

        var store = new Store(_dir);

        Assert.Equal(21, store.GetSettings().AutoRemoveDays); // the row lived only in the -wal file
        Assert.False(File.Exists(P("reel.db")));
        Assert.False(File.Exists(P("reel.db-wal")));
        Assert.False(File.Exists(P("reel.db-shm")));
        Assert.True(File.Exists(P("terminal.db")));
    }

    [Fact]
    public void Existing_terminal_database_is_left_alone()
    {
        new Store(_dir).SetSettings(TerminalSettings.Default with { AutoRemoveDays = 3 });
        SqliteConnection.ClearAllPools();
        MakeLegacyDb(21);

        Assert.False(Store.MigrateLegacyDb(_dir));
        Assert.Equal(3, new Store(_dir).GetSettings().AutoRemoveDays);
        Assert.True(File.Exists(P("reel.db"))); // not touched, not deleted
    }

    [Fact]
    public void Nothing_to_do_without_a_legacy_database()
    {
        Assert.False(Store.MigrateLegacyDb(_dir));
        Assert.Equal(TerminalSettings.Default, new Store(_dir).GetSettings());
    }
}
