using System.Globalization;

namespace Terminal.Server;

/// <summary>
/// Pure mapping from Radarr/Sonarr queue records (and the library entry) to <see cref="DownloadProgress"/>, plus the
/// downloads list. No I/O; the clock is passed in.
/// </summary>
public static class ProgressMap
{
    public static readonly TimeSpan RecentWindow = TimeSpan.FromDays(14);

    /// <summary>Most advanced active status wins when a series has several downloads.</summary>
    private static int Rank(string status) => status switch
    {
        "downloading" => 5,
        "importing" => 4,
        "queued" => 3,
        "stalled" => 2,
        "failed" => 1,
        _ => 0,
    };

    /// <summary>Arr "timeleft" ("hh:mm:ss" or "d.hh:mm:ss") in whole seconds; null when missing or not a time.</summary>
    public static long? ParseTimeLeft(string? s)
    {
        if (string.IsNullOrWhiteSpace(s) || !s.Contains(':')) return null;
        if (!TimeSpan.TryParse(s.Trim(), CultureInfo.InvariantCulture, out var t) || t < TimeSpan.Zero) return null;
        return (long)Math.Round(t.TotalSeconds);
    }

    /// <summary>"under a minute", "12 min", "1 h 5 min", "2 d 3 h".</summary>
    public static string FormatEta(long seconds)
    {
        if (seconds < 60) return "under a minute";
        var t = TimeSpan.FromSeconds(seconds);
        if (t.TotalHours < 1) return $"{t.Minutes} min";
        if (t.TotalDays < 1) return t.Minutes == 0 ? $"{t.Hours} h" : $"{t.Hours} h {t.Minutes} min";
        return t.Hours == 0 ? $"{(int)t.TotalDays} d" : $"{(int)t.TotalDays} d {t.Hours} h";
    }

    /// <summary>Done share of a download, 0-100 with one decimal; null without a size.</summary>
    public static double? Percent(double? size, double? left)
    {
        if (size is not > 0 || left is null) return null;
        var done = (size.Value - Math.Clamp(left.Value, 0, size.Value)) / size.Value * 100;
        return Math.Round(done, 1);
    }

    /// <summary>The record's warning text: errorMessage, else statusMessages (messages, or the title when none), joined.</summary>
    public static string? WarningText(ArrQueueRecord r)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(r.ErrorMessage)) parts.Add(r.ErrorMessage.Trim());
        else
            foreach (var m in r.StatusMessages ?? [])
            {
                var texts = (m.Messages ?? []).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x.Trim()).ToList();
                if (texts.Count == 0 && !string.IsNullOrWhiteSpace(m.Title)) texts.Add(m.Title.Trim());
                parts.AddRange(texts);
            }
        if (parts.Count == 0) return null;
        var text = string.Join("; ", parts.Distinct());
        return text.Length > 200 ? text[..200] : text;
    }

    private static string Lower(string? s) => (s ?? "").Trim().ToLowerInvariant();

    /// <summary>The status of one queue record.</summary>
    public static string StatusOf(ArrQueueRecord r)
    {
        var status = Lower(r.Status);
        var tracked = Lower(r.TrackedDownloadStatus);
        var state = Lower(r.TrackedDownloadState);
        if (status == "failed" || tracked == "error" || state is "failed" or "failedpending") return "failed";
        if (state is "importpending" or "importing" or "imported" || status == "completed") return "importing";
        if (status is "queued" or "paused" or "delay" or "downloadclientunavailable" or "fallback") return "queued";
        if (status == "warning") return "stalled";
        if (status == "downloading")
            return tracked == "warning" && ParseTimeLeft(r.Timeleft) is null ? "stalled" : "downloading";
        return "queued";
    }

    private static string Message(string status, double? percent, long? eta, int episodes, ArrQueueRecord? sample)
    {
        var warn = sample is null ? null : WarningText(sample);
        switch (status)
        {
            case "downloading":
            {
                var head = "Downloading" + (episodes > 1 ? $" {episodes} episodes" : "");
                if (percent is { } p) head += " " + Math.Floor(p).ToString(CultureInfo.InvariantCulture) + "%";
                return eta is { } e ? $"{head} · {FormatEta(e)} left" : head;
            }
            case "importing":
                return Lower(sample?.TrackedDownloadStatus) == "warning" && warn is not null ? "Import needs attention: " + warn : "Importing";
            case "stalled":
                return "Stalled: " + (warn ?? "no progress");
            case "failed":
                return warn is null ? "Download failed" : "Failed: " + warn;
            default:
                return Lower(sample?.Status) switch
                {
                    "paused" => "Paused in the download client",
                    "delay" => "Delayed by a delay profile",
                    "downloadclientunavailable" => "Download client unavailable",
                    _ => "In the download queue",
                };
        }
    }

    /// <summary>One queue record (a movie, or a single episode).</summary>
    public static DownloadProgress FromRecord(ArrQueueRecord r, bool series = false) => Aggregate([r], series)!;

    /// <summary>
    /// All queue records of one movie or series. Sizes are summed once per download (Sonarr repeats a season pack's
    /// size on every episode record), the percent comes from the sums, the ETA is the longest, and the status is the
    /// most advanced active one. Null for no records.
    /// </summary>
    public static DownloadProgress? Aggregate(IReadOnlyList<ArrQueueRecord> records, bool series)
    {
        if (records.Count == 0) return null;
        var downloads = records.GroupBy(r => string.IsNullOrWhiteSpace(r.DownloadId) ? "#" + r.Id : r.DownloadId).Select(g => g.First()).ToList();
        double? size = downloads.Any(d => d.Size is > 0) ? downloads.Sum(d => d.Size is > 0 ? d.Size.Value : 0) : null;
        double? left = size is null ? null : downloads.Sum(d => d.Size is > 0 ? Math.Clamp(d.Sizeleft ?? d.Size.Value, 0, d.Size.Value) : 0);
        var etas = downloads.Select(d => ParseTimeLeft(d.Timeleft)).Where(e => e is not null).Select(e => e!.Value).ToList();
        long? eta = etas.Count > 0 ? etas.Max() : null;

        var best = records.Select(r => (Record: r, Status: StatusOf(r))).OrderByDescending(x => Rank(x.Status)).First();
        var episodes = series ? records.Select(r => r.EpisodeId ?? -r.Id).Distinct().Count() : 0;
        var percent = Percent(size, left);
        if (best.Status is "stalled" or "failed") eta = null; // no useful ETA
        return new DownloadProgress(best.Status, percent, eta,
            size is null ? null : (long)Math.Round(size.Value), left is null ? null : (long)Math.Round(left.Value),
            Message(best.Status, percent, eta, episodes, best.Record), series ? episodes : null);
    }

    private static string Day(DateTimeOffset d) => d.ToString("MMM d, yyyy", CultureInfo.InvariantCulture);

    /// <summary>
    /// In Radarr/Sonarr with no files and nothing in the queue: a movie not yet released is "waiting" (with the next
    /// known release date), an unmonitored title is "waiting" too, anything else is "searching".
    /// </summary>
    public static DownloadProgress Missing(string kind, ArrMedia m, DateTimeOffset now)
    {
        var arr = kind == "movie" ? "Radarr" : "Sonarr";
        if (m.Monitored == false) return new DownloadProgress("waiting", null, null, null, null, $"Not monitored in {arr}", null);
        if (kind == "movie" && m.IsAvailable == false)
        {
            static bool Known(DateTimeOffset? d) => d is { Year: > 1900 };
            string? when = null;
            if (Known(m.DigitalRelease) && m.DigitalRelease > now) when = "digital " + Day(m.DigitalRelease!.Value);
            else if (Known(m.PhysicalRelease) && m.PhysicalRelease > now) when = "physical " + Day(m.PhysicalRelease!.Value);
            else if (Known(m.InCinemas)) when = m.InCinemas > now ? "in cinemas " + Day(m.InCinemas!.Value) : "in cinemas";
            return new DownloadProgress("waiting", null, null, null, null, when is null ? "Waiting for release" : $"Waiting for release ({when})", null);
        }
        return new DownloadProgress("searching", null, null, null, null, "Looking for a release", null);
    }

    /// <summary>A monitored movie that is not out yet ("Waiting for release"); listed whenever it was added.</summary>
    private static bool IsUnreleased(string kind, ArrMedia m) => kind == "movie" && m.Monitored != false && m.IsAvailable == false;

    private static bool HasFiles(string kind, ArrMedia m) => kind == "movie" ? m.HasFile : m.Statistics?.EpisodeFileCount > 0;

    private static List<ArrQueueRecord> RecordsOf(string kind, int id, IEnumerable<ArrQueueRecord> queue) =>
        queue.Where(r => (kind == "movie" ? r.MovieId : r.SeriesId) == id).ToList();

    /// <summary>Progress for a title on Search or a detail page: null unless it is in the Arr app without files.</summary>
    public static DownloadProgress? For(string kind, ArrMedia m, IReadOnlyList<ArrQueueRecord> queue, DateTimeOffset now)
    {
        if (m.Id <= 0 || HasFiles(kind, m)) return null;
        return Aggregate(RecordsOf(kind, m.Id, queue), kind != "movie") ?? Missing(kind, m, now);
    }

    /// <summary>
    /// Everything in progress for one app: titles with queue records (also ones that already have files: an upgrade or
    /// new episodes; their state stays "available"), plus monitored titles without files added in the last 14 days, and monitored movies not yet released (any age).
    /// </summary>
    public static List<(DateTimeOffset Added, DiscoverItem Item)> Downloads(string kind, IEnumerable<ArrMedia> library,
        IReadOnlyList<ArrQueueRecord> queue, DateTimeOffset now)
    {
        var list = new List<(DateTimeOffset, DiscoverItem)>();
        foreach (var m in library)
        {
            if (m.Id <= 0) continue;
            var records = RecordsOf(kind, m.Id, queue);
            DownloadProgress? progress;
            if (records.Count > 0) progress = Aggregate(records, kind != "movie");
            else if (!HasFiles(kind, m) && m.Monitored != false && (IsUnreleased(kind, m) || (m.Added is { } a && a.Year > 1900 && now - a <= RecentWindow)))
                progress = Missing(kind, m, now);
            else continue;
            var item = kind == "movie" ? DiscoverMap.FromRadarr(m) : DiscoverMap.FromSonarr(m);
            list.Add((m.Added is { Year: > 1900 } added ? added : DateTimeOffset.MinValue, item with { Progress = progress }));
        }
        return list;
    }
}
