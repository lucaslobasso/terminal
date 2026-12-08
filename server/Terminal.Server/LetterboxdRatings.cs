using System.Net;
using System.Text.RegularExpressions;

namespace Terminal.Server;

/// <summary>
/// Letterboxd averages for any title known by TMDB id (library, trending, search, detail pages), cached in
/// letterboxd_ratings. Needs no Letterboxd account, so it runs even when the Letterboxd sync is off.
/// <para>
/// Lookups are cache-only: unknown or stale titles go into a bounded, de-duplicated queue that a background worker
/// (<see cref="LetterboxdRatingsService"/>) works through politely: about one Letterboxd request a second (the scraper's
/// <see cref="LetterboxdScraper.Delay"/>), never while the watchlist scrape runs, and a pause after repeated failures.
/// </para>
/// <para>
/// Resolving: https://letterboxd.com/tmdb/{id}/ redirects to the film page of a TMDB movie id. It knows movie ids
/// only (checked 2026-12-08: /tmdb/1396/ - Breaking Bad's TV id - lands on the 1975 film "Mirror", "?type=tv" changes
/// nothing, /tmdb/tv/{id}/ is 403, and an unknown id answers 200 with a "TMDB Import Result" page instead of a film).
/// So the film page's data-tmdb-id/type must match, and series resolve only through a scraped watchlist/list film page
/// that says tv (letterboxd_films); otherwise they are stored as missing without any request.
/// </para>
/// </summary>
public sealed partial class LetterboxdRatings(UpstreamHttp http, Store store, LetterboxdScraper scraper, ILogger<LetterboxdRatings> log)
{
    public const int MaxQueue = 10_000;
    public static readonly TimeSpan RatingAge = LetterboxdScraper.RatingAge;
    public static readonly TimeSpan MissingAge = TimeSpan.FromDays(30);
    public static readonly TimeSpan FailurePause = TimeSpan.FromMinutes(15);
    private const int FailuresBeforePause = 3;
    private const int MaxRedirects = 3;
    private const string Service = "Letterboxd";

    private readonly Lock _lock = new();
    private readonly LinkedList<(string Kind, int TmdbId)> _queue = new();
    private readonly HashSet<(string Kind, int TmdbId)> _queued = [];
    private readonly SemaphoreSlim _drain = new(1, 1);
    private readonly SemaphoreSlim _signal = new(0);
    private DateTimeOffset _lastRequest = DateTimeOffset.MinValue;
    private DateTimeOffset _pausedUntil = DateTimeOffset.MinValue;

    /// <summary>Titles waiting to be resolved.</summary>
    public int Pending { get { lock (_lock) return _queue.Count; } }

    /// <summary>A rating is fresh for 14 days, a "missing" answer for 30.</summary>
    public static bool Fresh(LetterboxdRatingRow row, DateTimeOffset now) => now - row.FetchedAt < (row.Missing ? MissingAge : RatingAge);

    private static bool ValidKey((string Kind, int TmdbId) k) => k.Kind is "movie" or "series" && LetterboxdValues.ValidTmdb(k.TmdbId);

    /// <summary>
    /// The stored ratings of these titles (stale ones included); unknown and stale titles are queued. Urgent (a detail
    /// page) puts them at the front of the queue.
    /// </summary>
    public Dictionary<(string Kind, int TmdbId), LetterboxdRatingRow> Lookup(IEnumerable<(string Kind, int TmdbId)> keys, bool urgent = false)
    {
        var list = keys.Where(ValidKey).Distinct().ToList();
        if (list.Count == 0) return [];
        var found = store.GetLetterboxdRatings(list);
        var now = DateTimeOffset.UtcNow;
        Enqueue(list.Where(k => !found.TryGetValue(k, out var row) || !Fresh(row, now)), urgent);
        return found;
    }

    /// <summary>The Letterboxd average of a looked-up title, or null.</summary>
    public static double? Average(Dictionary<(string Kind, int TmdbId), LetterboxdRatingRow> found, string kind, int? tmdbId) =>
        tmdbId is { } id && found.TryGetValue((kind, id), out var row) && !row.Missing ? row.AvgRating : null;

    /// <summary>Queues titles once each (front = next up); at most <see cref="MaxQueue"/> wait. Returns how many were added.</summary>
    public int Enqueue(IEnumerable<(string Kind, int TmdbId)> keys, bool front = false)
    {
        var added = 0;
        lock (_lock)
        {
            foreach (var key in keys.Where(ValidKey))
            {
                if (_queued.Contains(key))
                {
                    if (front && _queue.Find(key) is { } node && node != _queue.First)
                    {
                        _queue.Remove(node);
                        _queue.AddFirst(node);
                    }
                    continue;
                }
                if (_queued.Count >= MaxQueue) break;
                _queued.Add(key);
                if (front) _queue.AddFirst(key); else _queue.AddLast(key);
                added++;
            }
            if (added > 0 && _signal.CurrentCount == 0) _signal.Release();
        }
        return added;
    }

    /// <summary>Waits until something is queued (or the timeout passes, so a pause ends without new work).</summary>
    public Task WaitForWorkAsync(TimeSpan timeout, CancellationToken ct) => _signal.WaitAsync(timeout, ct);

    /// <summary>
    /// Resolves queued titles until the queue is empty (one drain at a time). After three failed requests in a row
    /// (Letterboxd down or refusing) it stops for <see cref="FailurePause"/>; the queue is kept.
    /// </summary>
    public async Task DrainAsync(CancellationToken ct)
    {
        await _drain.WaitAsync(ct);
        try
        {
            var failures = 0;
            while (true)
            {
                (string Kind, int TmdbId) key;
                lock (_lock)
                {
                    if (_queue.Count == 0 || DateTimeOffset.UtcNow < _pausedUntil) return;
                    key = _queue.First!.Value;
                    _queue.RemoveFirst();
                    _queued.Remove(key);
                }
                try
                {
                    await ResolveAsync(key.Kind, key.TmdbId, ct);
                    failures = 0;
                }
                catch (UpstreamException e)
                {
                    if (++failures < FailuresBeforePause) continue;
                    lock (_lock) _pausedUntil = DateTimeOffset.UtcNow + FailurePause;
                    log.LogWarning("Letterboxd ratings paused for {Minutes} minutes after {Count} failures: {Error}",
                        (int)FailurePause.TotalMinutes, failures, e.Message);
                    return;
                }
            }
        }
        finally
        {
            _drain.Release();
        }
    }

    /// <summary>Looks one title up on Letterboxd (unless the cache got fresh meanwhile) and stores the answer.</summary>
    /// <exception cref="UpstreamException">Letterboxd failed; nothing is stored.</exception>
    public async Task ResolveAsync(string kind, int tmdbId, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        if (store.GetLetterboxdRatings([(kind, tmdbId)]).TryGetValue((kind, tmdbId), out var known) && Fresh(known, now)) return;
        if (kind != "movie")
        {
            // Letterboxd's TMDB route resolves movie ids only (see the class notes): no request for a series.
            store.SetLetterboxdRating(kind, tmdbId, new LetterboxdRatingRow(null, null, true, now));
            return;
        }
        var page = await FetchAsync(tmdbId, ct);
        var info = page is { } p ? LetterboxdHtml.Film(p.Slug, p.Html) : null;
        store.SetLetterboxdRating(kind, tmdbId, info is { TmdbType: "movie" } && info.TmdbId == tmdbId
            ? new LetterboxdRatingRow(info.Slug, info.AvgRating, false, DateTimeOffset.UtcNow)
            : new LetterboxdRatingRow(null, null, true, DateTimeOffset.UtcNow));
    }

    /// <summary>The film page /tmdb/{id}/ leads to, or null when there is none. Redirects are followed (at most three, Letterboxd only).</summary>
    private async Task<(string Slug, string Html)?> FetchAsync(int tmdbId, CancellationToken ct)
    {
        var url = $"{LetterboxdSync.LetterboxdBase}/tmdb/{tmdbId}/";
        for (var hop = 0; hop <= MaxRedirects; hop++)
        {
            await PaceAsync(ct);
            using var req = LetterboxdLinks.Get(url);
            using var res = await Http.SendAsync(http.Api, req, Service, ct);
            lock (_lock) _lastRequest = DateTimeOffset.UtcNow;
            // The production handler follows redirects itself and reports the final address here.
            var at = res.RequestMessage?.RequestUri ?? new Uri(url);
            if ((int)res.StatusCode is >= 300 and < 400)
            {
                if (res.Headers.Location is not { } location) return null;
                var next = location.IsAbsoluteUri ? location : new Uri(at, location);
                if (!IsLetterboxd(next)) return null;
                url = next.AbsoluteUri;
                continue;
            }
            if (res.StatusCode == HttpStatusCode.NotFound) return null;
            Http.EnsureOk(res, Service);
            return FilmSlug(at) is { } slug ? (slug, await res.Content.ReadAsStringAsync(ct)) : null;
        }
        return null;
    }

    private static bool IsLetterboxd(Uri u) => u.Scheme == Uri.UriSchemeHttps && u.Host is "letterboxd.com" or "www.letterboxd.com";

    [GeneratedRegex("^/film/([a-z0-9-]{1,200})/?$")]
    private static partial Regex FilmPath();

    /// <summary>The slug of a Letterboxd film page address (https://letterboxd.com/film/&lt;slug&gt;/), else null.</summary>
    public static string? FilmSlug(Uri u) =>
        IsLetterboxd(u) && FilmPath().Match(u.AbsolutePath) is { Success: true } m && LetterboxdHtml.ValidSlug(m.Groups[1].Value) ? m.Groups[1].Value : null;

    /// <summary>Waits for the watchlist scrape to finish, then keeps the scraper's gap since the last Letterboxd request.</summary>
    private async Task PaceAsync(CancellationToken ct)
    {
        while (scraper.Status.Running) await Task.Delay(TimeSpan.FromSeconds(2), ct);
        TimeSpan wait;
        lock (_lock) wait = _lastRequest + scraper.Delay - DateTimeOffset.UtcNow;
        if (wait > TimeSpan.Zero) await Task.Delay(wait, ct);
    }

    /// <summary>Queues every owner-library movie and series whose rating is unknown or stale. Returns how many were queued.</summary>
    public async Task<int> BackfillAsync(JellyfinApi jf, TerminalOptions opts, CancellationToken ct)
    {
        var ids = await LetterboxdEndpoints.LibraryIdsAsync(store, jf, opts, ct);
        var before = Pending;
        Lookup(ids.Keys);
        return Pending - before;
    }
}

/// <summary>Works through the Letterboxd rating queue in the background.</summary>
public sealed class LetterboxdRatingsService(LetterboxdRatings ratings, ILogger<LetterboxdRatingsService> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                await ratings.WaitForWorkAsync(TimeSpan.FromMinutes(1), stoppingToken);
                try
                {
                    await ratings.DrainAsync(stoppingToken);
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    log.LogWarning("Letterboxd ratings: {Error}", e.Message);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // shutting down
        }
    }
}
