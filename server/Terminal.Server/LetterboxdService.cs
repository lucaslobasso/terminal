using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

namespace Terminal.Server;

/// <summary>A Letterboxd sync cannot run as asked: Status is the HTTP status to answer.</summary>
public sealed class LetterboxdException(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}

/// <summary>
/// Letterboxd -> Terminal sync for the owner (the auto-remove owner profile): reads the RSS feed or an export zip, stores
/// the entries, marks matching unplayed library movies played on the Letterboxd watched date, and adds a "watched"
/// dismissal for every film (hides it from Trending). Needs JELLYFIN_API_KEY. One run at a time (RSS and import share a gate).
/// </summary>
public sealed class LetterboxdSync(UpstreamHttp http, JellyfinApi jf, Store store, TerminalOptions opts, AutoRemover remover,
    ILogger<LetterboxdSync> log)
{
    public const string LetterboxdBase = "https://letterboxd.com";
    private const int MaxErrors = 10;
    private readonly SemaphoreSlim _gate = new(1, 1);

    /// <summary>Pause between TMDB searches during an import (tests set zero).</summary>
    public TimeSpan TmdbDelay { get; set; } = TimeSpan.FromMilliseconds(100);

    public bool Available => opts.JellyfinApiKey is not null;
    public bool Running => _gate.CurrentCount == 0;

    /// <summary>The full result of the last run since start (status shows it, in case the import request was cut off).</summary>
    public LetterboxdSyncResult? LastResult { get; private set; }

    /// <exception cref="LetterboxdException">Busy (409), not configured (501/409).</exception>
    /// <exception cref="UpstreamException">Letterboxd or Jellyfin failed.</exception>
    public async Task<LetterboxdSyncResult> SyncRssAsync(CancellationToken ct)
    {
        var user = store.GetLetterboxdSettings().LetterboxdUser;
        if (user.Length == 0) throw new LetterboxdException(409, "Set the Letterboxd username first");
        return await RunAsync("rss", async owner =>
        {
            List<LetterboxdEntry> entries;
            using (var req = new HttpRequestMessage(HttpMethod.Get, $"{LetterboxdBase}/{user}/rss/"))
            {
                req.Headers.TryAddWithoutValidation("User-Agent", "Terminal/" + TerminalOptions.Version + " (self-hosted media companion)");
                req.Headers.TryAddWithoutValidation("Accept", "application/rss+xml, application/xml, text/xml");
                using var res = await Http.SendAsync(http.Api, req, "Letterboxd", ct);
                if (res.StatusCode == HttpStatusCode.NotFound) throw new UpstreamException($"Letterboxd has no user '{user}'");
                Http.EnsureOk(res, "Letterboxd");
                await using var s = await res.Content.ReadAsStreamAsync(ct);
                try { entries = LetterboxdRss.Parse(s); }
                catch (System.Xml.XmlException e) { throw new UpstreamException("Letterboxd returned an invalid RSS feed", e); }
            }
            var (added, updated) = store.UpsertLetterboxdEntries(entries);
            var movies = await MoviesAsync(owner, ct);
            return await ApplyAsync("rss", owner, movies, entries.Count, added, updated, entries.Count, 0, requireInLibraryWhenWatched: true, ct);
        }, ct);
    }

    /// <exception cref="InvalidDataException">Not a Letterboxd export zip (400).</exception>
    public Task<LetterboxdSyncResult> ImportAsync(Stream zip, CancellationToken ct) => RunAsync("export", async owner =>
    {
        var films = LetterboxdExport.Read(zip);
        var movies = await MoviesAsync(owner, ct);
        var known = new Dictionary<string, int>();
        foreach (var e in store.GetLetterboxdEntries()) known.TryAdd(Key(e.Title, e.Year), e.TmdbId);

        var entries = new List<LetterboxdEntry>();
        var unmatched = new List<LetterboxdUnmatched>();
        var tmdbCalls = 0;
        foreach (var f in films)
        {
            int? tmdb = known.TryGetValue(Key(f.Name, f.Year), out var k) ? k : null;
            string? poster = null;
            if (tmdb is null && LetterboxdMatch.InLibrary(f.Name, f.Year, movies) is { } m
                && int.TryParse(m.Provider("Tmdb"), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var id)
                && LetterboxdValues.ValidTmdb(id)) tmdb = id;
            string? reason = null;
            if (tmdb is null)
            {
                if (opts.TmdbApiKey is null) reason = "not in the library, and TMDB_API_KEY is not set";
                else
                {
                    try
                    {
                        var (hit, calls) = await SearchTmdbAsync(f.Name, f.Year, tmdbCalls, ct);
                        tmdbCalls += calls;
                        if (hit is not null) { tmdb = hit.Id; poster = DiscoverMap.TmdbImage(hit.PosterPath, "w342"); }
                        else reason = "not found on TMDB";
                    }
                    catch (UpstreamException e)
                    {
                        reason = "TMDB search failed: " + e.Message;
                    }
                }
            }
            if (tmdb is { } t && LetterboxdValues.ValidTmdb(t))
                entries.Add(new LetterboxdEntry(t, f.Name, f.Year, f.WatchedDate, f.Rating, f.Review, f.Rewatch, f.Liked, f.LetterboxdUri, "export", poster));
            else
                unmatched.Add(new LetterboxdUnmatched(f.Name, f.Year, f.LetterboxdUri, f.WatchedDate, f.Rating, reason ?? "no TMDB id"));
        }
        var (added, updated) = store.UpsertLetterboxdEntries(entries);
        store.ReplaceLetterboxdUnmatched(unmatched);
        return await ApplyAsync("export", owner, movies, films.Count, added, updated, entries.Count, unmatched.Count, requireInLibraryWhenWatched: false, ct);
    }, ct);

    private static string Key(string title, int? year) => LetterboxdMatch.Normalize(title) + "|" + year;

    private async Task<LetterboxdSyncResult> RunAsync(string source, Func<string, Task<LetterboxdSyncResult>> run, CancellationToken ct)
    {
        if (!Available) throw new LetterboxdException(501, "Letterboxd sync needs JELLYFIN_API_KEY");
        if (store.GetSettings().OwnerUserId is not { } owner)
            throw new LetterboxdException(409, "Pick the owner profile (Settings, auto-remove) first: Letterboxd marks that profile's movies");
        if (!await _gate.WaitAsync(0, ct)) throw new LetterboxdException(409, "A Letterboxd sync is already running");
        try
        {
            var result = await run(owner);
            LastResult = result;
            store.SetLetterboxdLastSync(new LetterboxdLastSync(Iso.Format(DateTimeOffset.UtcNow), source, result.Read, result.Added, result.Updated,
                result.Marked, result.Dismissed, result.Unmatched, result.Errors.Count > 0 ? result.Errors[0] : null));
            return result;
        }
        catch (Exception e) when (e is UpstreamException or InvalidDataException)
        {
            store.SetLetterboxdLastSync(new LetterboxdLastSync(Iso.Format(DateTimeOffset.UtcNow), source, 0, 0, 0, 0, 0, 0, e.Message));
            throw;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>The owner's library movies with what matching, planning and the preview read.</summary>
    private Task<List<JfItem>> MoviesAsync(string owner, CancellationToken ct) =>
        jf.QueryItemsAsync($"userId={Uri.EscapeDataString(owner)}&recursive=true&includeItemTypes=Movie" +
                           "&fields=ProviderIds,OriginalTitle,DateCreated,ParentId,Path&enableUserData=true&enableImages=false", opts.JellyfinApiKey!, ct);

    private async Task<LetterboxdSyncResult> ApplyAsync(string source, string owner, List<JfItem> movies, int read, int added, int updated,
        int matched, int unmatched, bool requireInLibraryWhenWatched, CancellationToken ct)
    {
        var key = opts.JellyfinApiKey!;
        var entries = store.GetLetterboxdEntries();
        var plan = LetterboxdPlanner.Plan(entries, movies, store.DismissedKeys(owner), requireInLibraryWhenWatched);
        var errors = new List<string>();
        var overlay = new List<JfItem>();
        var now = DateTimeOffset.UtcNow;
        foreach (var mark in plan.Marks)
        {
            var at = LetterboxdPlanner.PlayedAt(mark.Entry.WatchedDate);
            try
            {
                if (!await jf.MarkPlayedAsync(mark.Item.Id, owner, at, key, ct)) continue;
                store.SetLetterboxdJellyfin(mark.Entry.TmdbId, mark.Item.Id, now);
                overlay.Add(new JfItem
                {
                    Id = mark.Item.Id, Name = mark.Item.Name, Type = "Movie", ProviderIds = mark.Item.ProviderIds, ParentId = mark.Item.ParentId,
                    Path = mark.Item.Path, UserData = new JfUserData { Played = true, LastPlayedDate = at ?? now },
                });
            }
            catch (UpstreamException e)
            {
                if (errors.Count < MaxErrors) errors.Add($"{mark.Entry.Title}: {e.Message}");
                log.LogWarning("Letterboxd: marking {Title} played failed: {Error}", mark.Entry.Title, e.Message);
            }
        }
        foreach (var (tmdbId, jellyfinId) in plan.AlreadyPlayed)
            if (entries.FirstOrDefault(e => e.TmdbId == tmdbId)?.JellyfinId != jellyfinId) store.SetLetterboxdJellyfin(tmdbId, jellyfinId, null);
        var at0 = Iso.Format(now);
        foreach (var e in plan.Dismiss)
            store.AddDismissed(owner, new DismissedEntry("movie", e.TmdbId, "watched", e.Title, e.Year, DiscoverMap.Https(e.PosterUrl), false, at0));

        AutoRemovePreview? preview = null;
        if (opts.CanAutoRemove)
        {
            try
            {
                var settings = store.GetSettings();
                var candidates = await remover.PlanAsync(settings, ct, overlay) ?? [];
                var due = candidates.Where(c => c.DueAt(now)).ToList();
                var linked = store.GetLetterboxdEntries().Select(e => e.JellyfinId).Where(id => id is not null).ToHashSet();
                preview = new AutoRemovePreview(settings.AutoRemoveEnabled, settings.AutoRemoveDays, due.Count,
                    due.Count(c => linked.Contains(c.Item.Id)),
                    due.Select(c => new PendingRemoval(c.Item.Id, DeleteService.Title(c.Item), c.Kind, Iso.Format(c.WatchedAt), Iso.Format(c.RemoveAt), c.Kept)).ToList());
            }
            catch (UpstreamException e)
            {
                if (errors.Count < MaxErrors) errors.Add("auto-remove preview: " + e.Message);
            }
        }
        if (overlay.Count > 0) log.LogWarning("Letterboxd ({Source}): marked {Count} movie(s) played", source, overlay.Count);
        return new LetterboxdSyncResult(source, read, added, updated, matched, unmatched, overlay.Count, plan.AlreadyPlayed.Count,
            plan.NotInLibrary, plan.SkippedAddedLater, plan.Dismiss.Count, errors, preview);
    }

    /// <summary>TMDB /search/movie with the year, then without it. Returns the pick and the number of calls made.</summary>
    private async Task<(TmdbMovieHit? Hit, int Calls)> SearchTmdbAsync(string name, int? year, int callsSoFar, CancellationToken ct)
    {
        var calls = 0;
        foreach (var withYear in year is null ? new[] { false } : [true, false])
        {
            if (callsSoFar + calls > 0 && TmdbDelay > TimeSpan.Zero) await Task.Delay(TmdbDelay, ct);
            calls++;
            var path = "/search/movie?query=" + Uri.EscapeDataString(name) + (withYear ? "&year=" + year : "") + "&include_adult=false";
            var page = await TmdbGetAsync(path, ct);
            if (LetterboxdMatch.PickTmdb(name, year, page.Results) is { } hit) return (hit, calls);
        }
        return (null, calls);
    }

    private async Task<TmdbMovieSearch> TmdbGetAsync(string pathAndQuery, CancellationToken ct)
    {
        const string service = "TMDB";
        var key = opts.TmdbApiKey!;
        var url = RequestService.TmdbBase + pathAndQuery;
        var v3 = DiscoverMap.IsTmdbV3Key(key);
        if (v3) url += (url.Contains('?') ? "&" : "?") + "api_key=" + Uri.EscapeDataString(key);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!v3) req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + key);
        req.Headers.TryAddWithoutValidation("Accept", "application/json");
        using var res = await Http.SendAsync(http.Api, req, service, ct);
        Http.EnsureOk(res, service);
        return await Http.ReadAsync(res, LetterboxdUpstreamJson.Default.TmdbMovieSearch, service, ct);
    }
}

/// <summary>Syncs the Letterboxd RSS feed every 3 hours (first about 3 minutes after start) when enabled with a username.</summary>
public sealed class LetterboxdSyncService(LetterboxdSync sync, Store store, ILogger<LetterboxdSyncService> log) : BackgroundService
{
    public static readonly TimeSpan FirstRun = TimeSpan.FromMinutes(3);
    public static readonly TimeSpan Interval = TimeSpan.FromHours(3);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!sync.Available) return;
        try
        {
            await Task.Delay(FirstRun, stoppingToken);
            using var timer = new PeriodicTimer(Interval);
            do
            {
                var s = store.GetLetterboxdSettings();
                if (!s.LetterboxdEnabled || s.LetterboxdUser.Length == 0 || store.GetSettings().OwnerUserId is null) continue;
                try
                {
                    await sync.SyncRssAsync(stoppingToken);
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    log.LogWarning("Letterboxd sync failed: {Error}", e.Message);
                }
            } while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException)
        {
            // shutting down
        }
    }
}

public static class LetterboxdEndpoints
{
    public static void MapLetterboxd(this RouteGroupBuilder authed)
    {
        authed.MapGet("/letterboxd/status", (HttpContext http, Store store, LetterboxdSync sync) =>
        {
            if (!Admin(http)) return Fail(403, "admin only");
            var (total, rss, export, marked) = store.LetterboxdCounts();
            return Results.Json(new LetterboxdStatus(sync.Available, store.GetLetterboxdSettings(), store.GetSettings().OwnerUserId, sync.Running,
                store.GetLetterboxdLastSync(), total, rss, export, marked, store.GetLetterboxdUnmatched(), sync.LastResult),
                LetterboxdJson.Default.LetterboxdStatus);
        });

        authed.MapPut("/letterboxd/settings", (HttpContext http, Store store, JsonElement body) =>
        {
            if (!Admin(http)) return Fail(403, "admin only");
            var error = TryApply(store.GetLetterboxdSettings(), body, out var updated);
            if (error is not null) return Fail(400, error);
            store.SetLetterboxdSettings(updated);
            return Results.Json(updated, LetterboxdJson.Default.LetterboxdSettings);
        });

        authed.MapPost("/letterboxd/sync", async (HttpContext http, LetterboxdSync sync, IHostApplicationLifetime life) =>
        {
            if (!Admin(http)) return Fail(403, "admin only");
            return await Run(() => sync.SyncRssAsync(life.ApplicationStopping));
        });

        authed.MapPost("/letterboxd/import", async (HttpContext http, LetterboxdSync sync, IHostApplicationLifetime life) =>
        {
            if (!Admin(http)) return Fail(403, "admin only");
            const long max = LetterboxdExport.MaxZipBytes;
            if (http.Request.ContentLength is > max + 64 * 1024) return Fail(413, "the export zip must be at most 20 MB");
            if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit) limit.MaxRequestBodySize = max + 64 * 1024;
            var zip = new MemoryStream();
            try
            {
                if (http.Request.HasFormContentType)
                {
                    var form = await http.Request.ReadFormAsync(http.RequestAborted);
                    var file = form.Files["file"] ?? form.Files.FirstOrDefault();
                    if (file is null) return Fail(400, "send the export zip as the form field 'file'");
                    if (file.Length > max) return Fail(413, "the export zip must be at most 20 MB");
                    await using var s = file.OpenReadStream();
                    if (!await CopyCapped(s, zip, max, http.RequestAborted)) return Fail(413, "the export zip must be at most 20 MB");
                }
                else if (!await CopyCapped(http.Request.Body, zip, max, http.RequestAborted)) return Fail(413, "the export zip must be at most 20 MB");
            }
            catch (Exception e) when (e is InvalidDataException or BadHttpRequestException or IOException)
            {
                return Fail(400, "could not read the upload: " + e.Message);
            }
            if (zip.Length == 0) return Fail(400, "send the Letterboxd export zip (multipart field 'file', or the zip as the body)");
            zip.Position = 0;
            // Not the request's token: an import that lost its client still finishes (status shows the result).
            return await Run(() => sync.ImportAsync(zip, life.ApplicationStopping));
        });

        authed.MapDelete("/letterboxd/unmatched", (HttpContext http, Store store) =>
        {
            if (!Admin(http)) return Fail(403, "admin only");
            store.ClearLetterboxdUnmatched();
            return Results.NoContent();
        });

        authed.MapGet("/letterboxd/entry/{tmdbId}", (Store store, int tmdbId) =>
        {
            if (!LetterboxdValues.ValidTmdb(tmdbId)) return Fail(400, "tmdbId must be 1 to 100000000");
            if (store.GetLetterboxdEntry(tmdbId) is not { } e) return Fail(404, "not logged on Letterboxd");
            return Results.Json(new LetterboxdEntryResponse(e.TmdbId, e.Title, e.Year, e.WatchedDate, e.Rating, e.Review, e.Rewatch, e.Liked, e.LetterboxdUri),
                LetterboxdJson.Default.LetterboxdEntryResponse);
        });
    }

    private static async Task<IResult> Run(Func<Task<LetterboxdSyncResult>> run)
    {
        try
        {
            return Results.Json(await run(), LetterboxdJson.Default.LetterboxdSyncResult);
        }
        catch (LetterboxdException e)
        {
            return Fail(e.Status, e.Message);
        }
        catch (InvalidDataException e)
        {
            return Fail(400, "not a Letterboxd export zip: " + e.Message);
        }
        catch (UpstreamException e)
        {
            return Fail(502, e.Message);
        }
    }

    private static async Task<bool> CopyCapped(Stream from, Stream to, long max, CancellationToken ct)
    {
        var buf = new byte[81920];
        long total = 0;
        int n;
        while ((n = await from.ReadAsync(buf, ct)) > 0)
        {
            total += n;
            if (total > max) return false;
            await to.WriteAsync(buf.AsMemory(0, n), ct);
        }
        return true;
    }

    /// <summary>Partial PUT body: letterboxdUser (string, "" clears), letterboxdEnabled (bool). Returns the 400 text or null.</summary>
    public static string? TryApply(LetterboxdSettings current, JsonElement body, out LetterboxdSettings result)
    {
        result = current;
        if (body.ValueKind != JsonValueKind.Object) return "body must be a JSON object";
        var s = current;
        foreach (var p in body.EnumerateObject())
        {
            switch (p.Name)
            {
                case "letterboxdUser":
                    if (p.Value.ValueKind == JsonValueKind.Null) { s = s with { LetterboxdUser = "" }; break; }
                    if (p.Value.ValueKind != JsonValueKind.String) return "letterboxdUser must be a string";
                    var user = p.Value.GetString()!.Trim();
                    if (user.Length > 0 && !LetterboxdValues.ValidUser(user)) return "letterboxdUser must be 1-40 letters, digits or underscores";
                    s = s with { LetterboxdUser = user };
                    break;
                case "letterboxdEnabled":
                    if (p.Value.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) return "letterboxdEnabled must be true or false";
                    s = s with { LetterboxdEnabled = p.Value.GetBoolean() };
                    break;
                default:
                    return $"unknown setting '{p.Name}'";
            }
        }
        result = s;
        return null;
    }

    private static bool Admin(HttpContext http) => ((JellyfinUser)http.Items["user"]!).IsAdmin;

    private static IResult Fail(int status, string why) =>
        Results.Json(new ErrorResponse(why), TerminalJson.Default.ErrorResponse, statusCode: status);
}
