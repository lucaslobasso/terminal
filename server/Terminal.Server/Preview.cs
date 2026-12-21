using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using Transit;

namespace Terminal.Server;

// Samsung Smart Hub Preview (transit-ui docs/integration.md section 14): the tiles the TV home bar shows while the
// Terminal icon has focus. GET /tv/preview.json (TransitPreview.cs) for one Jellyfin user (PreviewService.UserIdAsync),
// with the images proxied from Jellyfin under /tv/preview/img/ so the TV never needs a Jellyfin token.

/// <summary>One planned tile: section, text, the item it opens or plays, and the series whose art it shows (episodes).</summary>
public sealed record PreviewTile(string Section, string Title, string? Subtitle, string ItemId, string? ImageSeriesId, string Action, bool Playable);

/// <summary>Pure: which tiles, in which order (unit-tested).</summary>
public static class PreviewPlanner
{
    public const string ContinueSection = "Continue watching";
    public const string LatestSection = "Recently added";
    public const int MaxTiles = 20;
    public const int MaxContinue = 14;
    public static readonly TimeSpan NewEpisodeWindow = TimeSpan.FromDays(7);

    /// <summary>
    /// Continue watching = items in progress, then the next episode of series being watched (one entry per series,
    /// the in-progress one wins, like the client's mergeContinueWatching), minus entries hidden and not played since
    /// (client hidden.ts), ordered by the latest activity: the resume item's last play, or for a next-up episode the
    /// series' last play (or the episode's arrival when it is newer than 7 days). Recently added = the newest movies and
    /// series not watched and not already shown, opening the detail page.
    /// </summary>
    public static List<PreviewTile> Plan(IReadOnlyList<JfItem> resume, IReadOnlyList<JfItem> nextUp,
        IReadOnlyDictionary<string, DateTimeOffset> seriesLastPlayed, IReadOnlyList<HiddenEntry> hidden,
        IReadOnlyList<JfItem> latest, DateTimeOffset now)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var cont = new List<(JfItem Item, bool NextUp, DateTimeOffset Activity, int Order)>();
        var hiddenAt = HiddenTimes(hidden);
        foreach (var (item, isNext) in resume.Select(i => (i, false)).Concat(nextUp.Select(i => (i, true))))
        {
            if (string.IsNullOrEmpty(item.Id) || item.Type is not ("Movie" or "Episode")) continue;
            if (isNext && item.Type != "Episode") continue;
            if (!seen.Add(item.SeriesId ?? item.Id)) continue;
            if (IsHidden(item, hiddenAt)) continue;
            var activity = item.UserData?.LastPlayedDate ?? DateTimeOffset.MinValue;
            if (isNext)
            {
                if (item.SeriesId is { } sid && seriesLastPlayed.TryGetValue(sid, out var last) && last > activity) activity = last;
                if (IsNew(item, now) && item.DateCreated!.Value > activity) activity = item.DateCreated.Value;
            }
            cont.Add((item, isNext, activity, cont.Count));
        }

        var tiles = new List<PreviewTile>();
        var shown = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (item, isNext, _, _) in cont.OrderByDescending(c => c.Activity).ThenBy(c => c.Order).Take(MaxContinue))
        {
            var episode = item.Type == "Episode";
            var title = episode ? First(item.SeriesName, item.Name) : item.Name;
            if (string.IsNullOrWhiteSpace(title)) continue;
            tiles.Add(new PreviewTile(ContinueSection, title!, episode ? EpisodeSubtitle(item, isNext && IsNew(item, now)) : Year(item),
                item.Id, episode ? item.SeriesId : null, "play", true));
            shown.Add(item.Id);
            if (item.SeriesId is { } s) shown.Add(s);
        }

        foreach (var item in latest)
        {
            if (tiles.Count >= MaxTiles) break;
            if (item.UserData?.Played == true) continue;
            string? id, title, subtitle;
            switch (item.Type)
            {
                case "Movie": id = item.Id; title = item.Name; subtitle = Year(item); break;
                case "Series": id = item.Id; title = item.Name; subtitle = null; break;
                case "Episode": id = item.SeriesId; title = First(item.SeriesName, item.Name); subtitle = EpisodeCode(item) is { } c ? "New · " + c : null; break;
                default: continue;
            }
            if (string.IsNullOrEmpty(id) || string.IsNullOrWhiteSpace(title) || !shown.Add(id)) continue;
            tiles.Add(new PreviewTile(LatestSection, title!, subtitle, id, null, "open", false));
        }
        return tiles;
    }

    /// <summary>"S1:E6", or null without both numbers.</summary>
    public static string? EpisodeCode(JfItem e) =>
        e.ParentIndexNumber is { } s && e.IndexNumber is { } n ? $"S{s}:E{n}" + (e.IndexNumberEnd is { } end && end > n ? $"-{end}" : "") : null;

    /// <summary>"S1:E6 · Name", "New episode · S1:E6", or what is known of them.</summary>
    public static string? EpisodeSubtitle(JfItem e, bool isNew)
    {
        var code = EpisodeCode(e);
        if (isNew) return code is null ? "New episode" : "New episode · " + code;
        var name = string.IsNullOrWhiteSpace(e.Name) ? null : e.Name.Trim();
        return code is null ? name : name is null ? code : code + " · " + name;
    }

    public static bool IsNew(JfItem e, DateTimeOffset now) => e.DateCreated is { } at && at <= now.AddMinutes(5) && now - at <= NewEpisodeWindow;

    private static string? Year(JfItem m) => m.ProductionYear is { } y and > 0 ? y.ToString(CultureInfo.InvariantCulture) : null;

    private static string? First(string? a, string? b) => !string.IsNullOrWhiteSpace(a) ? a : b;

    private static Dictionary<string, DateTimeOffset> HiddenTimes(IReadOnlyList<HiddenEntry> hidden)
    {
        var at = new Dictionary<string, DateTimeOffset>(StringComparer.Ordinal);
        foreach (var h in hidden)
            at[h.ItemId] = DateTimeOffset.TryParse(h.HiddenAt, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t) ? t : DateTimeOffset.MaxValue;
        return at;
    }

    // Same rule as the client's filterHidden (api/hidden.ts): hidden by its own id or its series id unless the item was
    // played after every matching hide.
    private static bool IsHidden(JfItem item, Dictionary<string, DateTimeOffset> hiddenAt)
    {
        if (hiddenAt.Count == 0) return false;
        var played = item.UserData?.LastPlayedDate;
        bool After(string? id) => id is null || !hiddenAt.TryGetValue(id, out var h) || (played is { } p && p > h);
        return !After(item.Id) || !After(item.SeriesId);
    }

    /// <summary>The image URL path of a tile (TransitPreview.Url adds host and ?k=).</summary>
    public static string ImagePath(PreviewTile t) =>
        TransitPreviewDefaults.ImagePrefix + "img/" + t.ItemId + ".jpg" + (t.ImageSeriesId is { } s ? "?s=" + s : "");
}

/// <summary>Pure: the Jellyfin image requests to try for a tile, and whether an answer fits Samsung's rules.</summary>
public static class PreviewImages
{
    private const string Wide = "fillWidth=480&fillHeight=270&quality=80&format=Jpg";
    private const string Tall = "maxWidth=640&maxHeight=360&quality=80&format=Jpg";

    /// <summary>
    /// "/Items/{id}/Images/{type}?..." in order: for an episode (series given) the series' Thumb and Backdrop, the
    /// episode still, then the series poster; else the item's Thumb, Backdrop, then its poster.
    /// </summary>
    public static List<string> Candidates(string itemId, string? seriesId)
    {
        string P(string id, string type, string q) => $"/Items/{Uri.EscapeDataString(id)}/Images/{type}?{q}";
        return seriesId is { } s
            ? [P(s, "Thumb", Wide), P(s, "Backdrop", Wide), P(itemId, "Primary", Wide), P(s, "Primary", Tall)]
            : [P(itemId, "Thumb", Wide), P(itemId, "Backdrop", Wide), P(itemId, "Primary", Tall)];
    }

    /// <summary>A JPEG at most 360 KB and 250-360 px tall.</summary>
    public static bool Fits(byte[] jpg) =>
        jpg.Length <= TransitPreviewRatio.MaxBytes && JpegSize(jpg) is { } size
        && size.Height is >= TransitPreviewRatio.MinHeight and <= TransitPreviewRatio.MaxHeight;

    /// <summary>Width and height from the first SOF marker, or null when the bytes are not a JPEG.</summary>
    public static (int Width, int Height)? JpegSize(ReadOnlySpan<byte> b)
    {
        if (b.Length < 4 || b[0] != 0xFF || b[1] != 0xD8) return null;
        var i = 2;
        while (i + 3 < b.Length)
        {
            if (b[i] != 0xFF) return null;
            var marker = b[i + 1];
            if (marker == 0xFF) { i++; continue; } // fill byte
            if (marker is 0xD8 or 0x01 or (>= 0xD0 and <= 0xD7)) { i += 2; continue; } // no length
            if (marker == 0xD9 || marker == 0xDA) return null; // end / scan data before any frame header
            var len = (b[i + 2] << 8) | b[i + 3];
            if (len < 2) return null;
            if (marker is >= 0xC0 and <= 0xCF and not 0xC4 and not 0xC8 and not 0xCC)
            {
                if (i + 8 >= b.Length) return null;
                return ((b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]);
            }
            i += 2 + len;
        }
        return null;
    }
}

/// <summary>Jellyfin side of the preview: whose tiles, the lists, and the images (cached).</summary>
public sealed class PreviewService(JellyfinApi jf, TerminalOptions opts, Store store, IServiceProvider services, ILogger<PreviewService> log)
{
    private static readonly TimeSpan ImageLifetime = TimeSpan.FromHours(6);
    private const int MaxCachedImages = 256;
    private readonly ConcurrentDictionary<string, (byte[] Bytes, DateTimeOffset At)> _images = new(StringComparer.Ordinal);

    public bool Available => opts.JellyfinApiKey is not null;

    /// <summary>
    /// The Jellyfin user whose tiles the TV shows (the preview request is the device, not a person). In order:
    /// TERMINAL_PREVIEW_USER (a Jellyfin user name or id), the first transit PIN user with a Jellyfin user, the
    /// auto-remove owner (Settings), else the only Jellyfin user. Null when none matches.
    /// </summary>
    public async Task<string?> UserIdAsync(CancellationToken ct)
    {
        var users = await jf.GetUsersAsync(opts.JellyfinApiKey!, ct);
        return PickUser(users, opts.PreviewUser,
            services.GetService<TransitAuth>()?.Users.All().Select(u => u.JellyfinUser),
            store.GetSettings().OwnerUserId);
    }

    /// <summary>Pure: the user picked by the rules of UserIdAsync.</summary>
    public static string? PickUser(IReadOnlyList<JfUser> users, string? configured, IEnumerable<string?>? transitUsers, string? owner)
    {
        string? Match(string? want)
        {
            if (string.IsNullOrWhiteSpace(want)) return null;
            want = want.Trim();
            var bare = want.Replace("-", "");
            return users.FirstOrDefault(u => string.Equals(u.Id.Replace("-", ""), bare, StringComparison.OrdinalIgnoreCase))?.Id
                ?? users.FirstOrDefault(u => string.Equals(u.Name, want, StringComparison.OrdinalIgnoreCase))?.Id;
        }
        if (configured is not null) return Match(configured); // explicit: no silent fallback to someone else
        foreach (var t in transitUsers ?? [])
            if (Match(t) is { } id) return id;
        return Match(owner) ?? (users.Count == 1 ? users[0].Id : null);
    }

    /// <summary>The tiles, or an empty list when Jellyfin is not configured, unreachable or no user matches.</summary>
    public async Task<List<PreviewTile>> TilesAsync(DateTimeOffset now, CancellationToken ct)
    {
        if (!Available) return [];
        try
        {
            var user = await UserIdAsync(ct);
            if (user is null)
            {
                log.LogWarning("Smart Hub preview: no Jellyfin user (set TERMINAL_PREVIEW_USER)");
                return [];
            }
            var key = opts.JellyfinApiKey!;
            var u = "userId=" + Uri.EscapeDataString(user);
            var resumeTask = jf.GetListAsync($"/UserItems/Resume?{u}&limit=20&mediaTypes=Video&includeItemTypes=Movie,Episode&fields=DateCreated&enableImages=false&enableUserData=true", key, ct);
            var nextTask = jf.GetListAsync($"/Shows/NextUp?{u}&limit=20&enableResumable=false&enableRewatching=false&fields=DateCreated&enableImages=false&enableUserData=true", key, ct);
            var playedTask = jf.GetListAsync($"/Items?{u}&recursive=true&includeItemTypes=Episode&isPlayed=true&sortBy=DatePlayed&sortOrder=Descending&limit=200&enableImages=false&enableUserData=true", key, ct);
            var latestTask = LatestAsync(u, key, ct);
            await Task.WhenAll(resumeTask, nextTask, playedTask, latestTask);
            var lastPlayed = new Dictionary<string, DateTimeOffset>(StringComparer.Ordinal);
            foreach (var e in playedTask.Result)
                if (e.SeriesId is { } s && e.UserData?.LastPlayedDate is { } at && (!lastPlayed.TryGetValue(s, out var cur) || at > cur))
                    lastPlayed[s] = at;
            return PreviewPlanner.Plan(resumeTask.Result, nextTask.Result, lastPlayed, store.GetHidden(user), latestTask.Result, now);
        }
        catch (Exception e) when (e is UpstreamException or OperationCanceledException)
        {
            if (!ct.IsCancellationRequested) log.LogWarning("Smart Hub preview: {Error}", e.Message);
            return [];
        }
    }

    // Recently added across libraries, grouped by series like the home rows. A failure here keeps Continue watching.
    private async Task<List<JfItem>> LatestAsync(string userQuery, string key, CancellationToken ct)
    {
        try
        {
            return await jf.GetArrayAsync($"/Items/Latest?{userQuery}&limit=40&groupItems=true&fields=DateCreated&enableImages=false&enableUserData=true", key, ct);
        }
        catch (UpstreamException)
        {
            return [];
        }
    }

    /// <summary>The tile image (JPEG within Samsung's limits), or null. Cached for 6 hours.</summary>
    public async Task<byte[]?> ImageAsync(string itemId, string? seriesId, CancellationToken ct)
    {
        if (!Available) return null;
        var cacheKey = itemId + "|" + seriesId;
        var now = DateTimeOffset.UtcNow;
        if (_images.TryGetValue(cacheKey, out var hit) && now - hit.At < ImageLifetime) return hit.Bytes;
        byte[]? fallback = null;
        foreach (var path in PreviewImages.Candidates(itemId, seriesId))
        {
            byte[]? bytes;
            try { bytes = await jf.GetImageAsync(path, opts.JellyfinApiKey!, ct); }
            catch (UpstreamException) { return null; }
            if (bytes is null) continue;
            if (PreviewImages.Fits(bytes)) { fallback = bytes; break; }
            // A JPEG of the wrong height still beats no picture; never one over 360 KB.
            if (fallback is null && bytes.Length <= TransitPreviewRatio.MaxBytes && PreviewImages.JpegSize(bytes) is not null) fallback = bytes;
        }
        if (fallback is null) return null;
        if (_images.Count >= MaxCachedImages) _images.Clear();
        _images[cacheKey] = (fallback, now);
        return fallback;
    }
}

public static class PreviewEndpoints
{
    public static void MapPreview(this WebApplication app)
    {
        app.MapTransitPreview(async ctx =>
        {
            var now = DateTimeOffset.UtcNow;
            var svc = ctx.RequestServices.GetRequiredService<PreviewService>();
            var tiles = await svc.TilesAsync(now, ctx.RequestAborted);
            if (tiles.Count == 0) return TransitPreview.Empty(now);
            var p = new TransitPreviewBuilder();
            string? section = null;
            foreach (var t in tiles)
            {
                if (t.Section != section) { p.Section(t.Section); section = t.Section; }
                p.Tile(t.Title, TransitPreview.Url(ctx, PreviewPlanner.ImagePath(t)), TransitPreviewBuilder.Action(t.Action, t.ItemId),
                    t.Subtitle, TransitPreviewRatio.Wide, t.Playable);
            }
            // The TV asks about every 10 minutes anyway; a short expiry keeps progress fresh if it honours it.
            return p.Build(now, TimeSpan.FromHours(1));
        });

        app.MapGet(TransitPreviewDefaults.ImagePrefix + "img/{file}", async (HttpContext ctx, PreviewService svc, string file, string? s) =>
        {
            var id = file.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase) ? file[..^4] : file;
            if (!Ids.Valid(id) || (s is not null && !Ids.Valid(s))) return Results.NotFound();
            var bytes = await svc.ImageAsync(id, s, ctx.RequestAborted);
            if (bytes is null) return Results.NotFound();
            ctx.Response.Headers.CacheControl = "public, max-age=21600";
            return Results.Bytes(bytes, "image/jpeg");
        });
    }
}
