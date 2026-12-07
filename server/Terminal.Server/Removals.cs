namespace Terminal.Server;

public sealed record RemovalCandidate(JfItem Item, string Kind, DateTimeOffset WatchedAt, DateTimeOffset RemoveAt, bool Kept)
{
    public bool DueAt(DateTimeOffset now) => !Kept && RemoveAt <= now;
}

/// <summary>Pure selection for auto-remove; GET /api/removals/pending and the job both use it.</summary>
public static class RemovalPlanner
{
    /// <param name="played">The owner's played movies and episodes.</param>
    /// <param name="kept">Kept ids: an item, or its season or series.</param>
    /// <param name="inProgress">Items some user is partway through; never removed, not listed.</param>
    /// <param name="movies">Radarr is configured.</param>
    /// <param name="episodes">Sonarr is configured.</param>
    /// <returns>Every candidate with its removal time, soonest first. Due ones are those with removeAt &lt;= now and not kept.</returns>
    public static List<RemovalCandidate> Plan(IEnumerable<JfItem> played, IReadOnlySet<string> kept, IReadOnlySet<string> inProgress,
        int days, bool movies, bool episodes)
    {
        var list = new List<RemovalCandidate>();
        foreach (var item in played)
        {
            var kind = item.Type switch
            {
                "Movie" when movies => "movie",
                "Episode" when episodes => "episode",
                _ => null,
            };
            if (kind is null || item.UserData is not { Played: true, LastPlayedDate: { } watched }) continue;
            if (inProgress.Contains(item.Id)) continue;
            var isKept = kept.Contains(item.Id) || Has(kept, item.SeasonId) || Has(kept, item.SeriesId) || Has(kept, item.ParentId);
            list.Add(new RemovalCandidate(item, kind, watched, watched.AddDays(days), isKept));
        }
        list.Sort((a, b) => a.RemoveAt.CompareTo(b.RemoveAt));
        return list;
    }

    private static bool Has(IReadOnlySet<string> set, string? id) => id is not null && set.Contains(id);
}

/// <summary>Gathers what the planner needs from Jellyfin (with the API key) and runs removals.</summary>
public sealed class AutoRemover(JellyfinApi jf, DeleteService deleter, Store store, TerminalOptions opts, ILogger<AutoRemover> log)
{
    private readonly SemaphoreSlim _gate = new(1, 1);

    /// <summary>Null when auto-remove is not possible (no API key or *arr) or no owner is set.</summary>
    /// <param name="alsoPlayed">Items to count as played as given, over what Jellyfin answers (the Letterboxd preview).</param>
    public async Task<List<RemovalCandidate>?> PlanAsync(TerminalSettings settings, CancellationToken ct, IReadOnlyCollection<JfItem>? alsoPlayed = null)
    {
        if (!opts.CanAutoRemove || settings.OwnerUserId is not { } owner) return null;
        var key = opts.JellyfinApiKey!;

        var played = await jf.QueryItemsAsync(
            $"userId={Uri.EscapeDataString(owner)}&recursive=true&includeItemTypes=Movie,Episode&isPlayed=true" +
            "&fields=ProviderIds,ParentId,Path&enableUserData=true&enableImages=false", key, ct);
        if (alsoPlayed is { Count: > 0 })
        {
            var ids = alsoPlayed.Select(i => i.Id).ToHashSet();
            played = played.Where(i => !ids.Contains(i.Id)).Concat(alsoPlayed).ToList();
        }

        var inProgress = new HashSet<string>();
        foreach (var user in await jf.GetUsersAsync(key, ct))
            foreach (var r in await jf.GetResumeAsync(user.Id, key, ct))
                inProgress.Add(r.Id);

        return RemovalPlanner.Plan(played, store.GetKeep().ToHashSet(), inProgress, settings.AutoRemoveDays,
            deleter.HasRadarr, deleter.HasSonarr);
    }

    /// <summary>One pass of the job. Returns the number of files deleted.</summary>
    public async Task<int> RunOnceAsync(CancellationToken ct)
    {
        var settings = store.GetSettings();
        if (!settings.AutoRemoveEnabled) return 0;
        if (!await _gate.WaitAsync(0, ct)) return 0;
        try
        {
            var plan = await PlanAsync(settings, ct);
            if (plan is null) return 0;
            var now = DateTimeOffset.UtcNow;
            var deleted = 0;
            foreach (var c in plan.Where(c => c.DueAt(now)))
            {
                try
                {
                    var outcome = await deleter.RemovePlayedAsync(c.Item, opts.JellyfinApiKey!, settings.OwnerUserId!, ct);
                    if (outcome.Status == 200) deleted += outcome.Deleted;
                    else log.LogWarning("Auto-remove skipped {Title}: {Message}", DeleteService.Title(c.Item), outcome.Message);
                }
                catch (UpstreamException e)
                {
                    log.LogWarning("Auto-remove failed for {Title}: {Error}", DeleteService.Title(c.Item), e.Message);
                }
            }
            if (deleted > 0)
            {
                log.LogWarning("Auto-remove deleted {Count} file(s)", deleted);
                await jf.RefreshLibraryAsync(opts.JellyfinApiKey!, ct);
            }
            return deleted;
        }
        finally
        {
            _gate.Release();
        }
    }
}

/// <summary>Runs auto-remove once a day, first about two minutes after start, when it is enabled in the settings.</summary>
public sealed class AutoRemoveService(AutoRemover remover, TerminalOptions opts, ILogger<AutoRemoveService> log) : BackgroundService
{
    public static readonly TimeSpan FirstRun = TimeSpan.FromMinutes(2);
    public static readonly TimeSpan Interval = TimeSpan.FromDays(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!opts.CanAutoRemove) return;
        try
        {
            await Task.Delay(FirstRun, stoppingToken);
            using var timer = new PeriodicTimer(Interval);
            do
            {
                try
                {
                    await remover.RunOnceAsync(stoppingToken);
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    log.LogError("Auto-remove run failed: {Error}", e.Message);
                }
            } while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException)
        {
            // shutting down
        }
    }
}
