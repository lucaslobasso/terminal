namespace Terminal.Server;

/// <summary>Pure matching between Jellyfin items and Radarr/Sonarr records.</summary>
public static class ArrMatch
{
    public static int? ParseInt(string? s) => int.TryParse(s, out var v) && v > 0 ? v : null;

    private static bool SameImdb(string? a, string? b) =>
        !string.IsNullOrWhiteSpace(a) && !string.IsNullOrWhiteSpace(b) && string.Equals(a.Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// The last <paramref name="n"/> segments of a path, lower case, '/'-separated; null when the path has fewer.
    /// Jellyfin and Radarr/Sonarr see the same disk under different container roots (/media/tv vs /data/TV),
    /// so only the tail can be compared.
    /// </summary>
    public static string? Tail(string? path, int n)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        var parts = path.Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (parts.Length < n) return null;
        return string.Join('/', parts[^n..]).ToLowerInvariant();
    }

    private static bool SameTail(string? a, string? b, int n) => Tail(a, n) is { } x && x == Tail(b, n);

    /// <summary>
    /// The Radarr movie for a Jellyfin movie: TMDb id, else IMDb id, else the same file (movie folder + file name),
    /// which also finds a movie Jellyfin identified differently from Radarr.
    /// </summary>
    public static RadarrMovie? FindMovie(IEnumerable<RadarrMovie> movies, int? tmdbId, string? imdbId, string? jellyfinPath = null)
    {
        var list = movies as IList<RadarrMovie> ?? movies.ToList();
        return (tmdbId is { } t ? list.FirstOrDefault(m => m.TmdbId == t) : null)
               ?? list.FirstOrDefault(m => SameImdb(m.ImdbId, imdbId))
               ?? (jellyfinPath is null ? null : list.FirstOrDefault(m => SameTail(m.MovieFile?.Path, jellyfinPath, 2)));
    }

    /// <summary>
    /// The Sonarr series for a Jellyfin series: TVDB id, else TMDb id, else IMDb id, else the same series folder name.
    /// </summary>
    public static SonarrSeries? FindSeries(IEnumerable<SonarrSeries> series, int? tvdbId, string? imdbId, int? tmdbId = null, string? jellyfinPath = null)
    {
        var list = series as IList<SonarrSeries> ?? series.ToList();
        return (tvdbId is { } t ? list.FirstOrDefault(s => s.TvdbId == t) : null)
               ?? (tmdbId is { } m ? list.FirstOrDefault(s => s.TmdbId == m) : null)
               ?? list.FirstOrDefault(s => SameImdb(s.ImdbId, imdbId))
               ?? (jellyfinPath is null ? null : list.FirstOrDefault(s => SameTail(s.Path, jellyfinPath, 1)));
    }

    /// <summary>
    /// Sonarr episodes for a Jellyfin episode: season = ParentIndexNumber, episode = IndexNumber
    /// (through IndexNumberEnd for a multi-episode file). Empty when the numbers are missing.
    /// </summary>
    public static List<SonarrEpisode> EpisodesFor(IEnumerable<SonarrEpisode> episodes, JfItem jfEpisode)
    {
        if (jfEpisode.ParentIndexNumber is not { } season || jfEpisode.IndexNumber is not { } first) return [];
        var last = jfEpisode.IndexNumberEnd is { } end && end >= first ? end : first;
        return episodes.Where(e => e.SeasonNumber == season && e.EpisodeNumber >= first && e.EpisodeNumber <= last).ToList();
    }

    /// <summary>What to delete and unmonitor for a set of chosen episodes.</summary>
    /// <param name="all">Every episode of the series.</param>
    /// <param name="chosen">The episodes the user (or the auto-remove job) picked.</param>
    /// <param name="onlyWhollyChosen">
    /// When true, a file shared with an episode that was not chosen (a multi-episode file) is kept, so a
    /// "watched" sweep never deletes an unwatched episode. When false the file goes and every episode in it is unmonitored.
    /// </param>
    public static (List<int> FileIds, List<int> UnmonitorIds) Plan(IReadOnlyList<SonarrEpisode> all, IReadOnlyCollection<SonarrEpisode> chosen, bool onlyWhollyChosen)
    {
        var chosenIds = chosen.Select(e => e.Id).ToHashSet();
        var files = new List<int>();
        foreach (var fileId in chosen.Where(e => e.EpisodeFileId > 0).Select(e => e.EpisodeFileId).Distinct())
        {
            var sharers = all.Where(e => e.EpisodeFileId == fileId);
            if (onlyWhollyChosen && sharers.Any(e => !chosenIds.Contains(e.Id))) continue;
            files.Add(fileId);
        }
        // Unmonitor what lost its file (including siblings in a shared file) and chosen episodes that had none.
        // A chosen episode whose shared file was kept stays monitored: it still has its file.
        var unmonitor = all.Where(e => e.EpisodeFileId > 0 && files.Contains(e.EpisodeFileId)).Select(e => e.Id)
            .Concat(chosen.Where(c => c.EpisodeFileId == 0).Select(c => c.Id))
            .Distinct().Order().ToList();
        return (files, unmonitor);
    }
}
