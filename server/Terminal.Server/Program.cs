using System.Text.Json;
using Microsoft.AspNetCore.Cors.Infrastructure;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.Extensions.FileProviders;
using Terminal.Server;
using Transit;

// The CLI of the shared PIN gate (--transit-set-pin ...) runs before anything else and exits.
if (TransitAuth.RunCli(args)) return;

var builder = WebApplication.CreateSlimBuilder(args);
var opts = TerminalOptions.From(builder.Configuration);

builder.WebHost.UseUrls($"http://0.0.0.0:{opts.Port}");
builder.Logging.SetMinimumLevel(LogLevel.Warning);
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.TypeInfoResolverChain.Insert(0, TerminalJson.Default));
builder.Services.AddCors();
// Shared transit PIN gate (transit-ui docs/integration.md section 12): off until TRANSIT_SECRET is set.
// /api/health stays open for the Docker healthcheck. The Jellyfin-token auth below still applies on top.
builder.Services.AddTransitAuth(o =>
{
    o.AppName = "Terminal";
    o.OpenPaths.Add("/api/health");
    // Radarr's Letterboxd list feed: Radarr has no PIN session; the feed's own token guards it (LetterboxdService.cs).
    o.OpenPaths.Add(LetterboxdEndpoints.FeedPath);
});
builder.Services.AddSingleton(opts);
builder.Services.AddSingleton(new Store(opts.DataDir));
builder.Services.AddSingleton<ITokenValidator>(_ =>
    new JellyfinTokenValidator(new HttpClient { Timeout = TimeSpan.FromSeconds(5) }, opts.JellyfinInternalUrl));
builder.Services.AddSingleton(_ => UpstreamHttp.CreateDefault());
builder.Services.AddSingleton<JellyfinApi>();
builder.Services.AddSingleton<DeleteService>();
builder.Services.AddSingleton<RequestService>();
builder.Services.AddSingleton<AutoRemover>();
builder.Services.AddSingleton<YtResolver>();
builder.Services.AddSingleton<TranscodeService>();
builder.Services.AddSingleton(_ => new RemoteLog());
builder.Services.AddHostedService<AutoRemoveService>();
// Letterboxd -> Terminal sync (LetterboxdService.cs).
builder.Services.AddSingleton<LetterboxdSync>();
builder.Services.AddSingleton<LetterboxdScraper>();
builder.Services.AddHostedService<LetterboxdSyncService>();
// Letterboxd averages by TMDB id for every card (LetterboxdRatings.cs): cache + background queue.
builder.Services.AddSingleton<LetterboxdRatings>();
builder.Services.AddHostedService<LetterboxdRatingsService>();
// Samsung Smart Hub Preview tiles (Preview.cs).
builder.Services.AddSingleton<PreviewService>();

var app = builder.Build();
var webFound = Directory.Exists(opts.WebDir);
Console.WriteLine($"Terminal companion {TerminalOptions.Version}: port {opts.Port}, jellyfin {opts.JellyfinUrl}, data {opts.DataDir}, web {(webFound ? opts.WebDir : "not found")}");
Console.WriteLine($"Features: delete {(opts.CanDelete ? $"on (radarr {(opts.Radarr is null ? "no" : "yes")}, sonarr {(opts.Sonarr is null ? "no" : "yes")})" : "off")}, " +
                  $"auto-remove {(opts.CanAutoRemove ? "available" : "off")}, trailers/recaps {(opts.CanYouTube ? "on" : "off")}, " +
                  $"add media {(opts.CanRequest ? "on" : "off")}, trending {(opts.CanTrending ? "on" : "off")}");

// A refused change (POST/PUT/DELETE under /api: delete, hide, keep, settings...) is logged with its status and
// whether the device key header came along, so a TV whose actions fail shows up in `docker logs` (the container
// logs at Warning level; GETs are left out, they are too many). Outermost, so the PIN gate's 401s count too.
app.Use(async (ctx, next) =>
{
    await next(ctx);
    var req = ctx.Request;
    if (ctx.Response.StatusCode >= 400 && RequestLog.Logged(req.Method, req.Path))
        app.Logger.LogWarning("{Line}", RequestLog.Line(req.Method, req.Path, ctx.Response.StatusCode,
            req.Headers.ContainsKey(TransitAuth.DeviceHeader), req.Headers.Origin.ToString()));
});

// X-Reel-Token: the header of clients from before the rename (when the app was called Reel).
app.UseCors(p => p.AllowAnyOrigin().WithMethods("GET", "POST", "PUT", "DELETE", "OPTIONS")
    .WithTransitHeaders("X-Terminal-Token", "X-Reel-Token"));
app.UseTransitAuth();

if (webFound)
{
    var files = new PhysicalFileProvider(opts.WebDir);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = files,
        OnPrepareResponse = ctx =>
        {
            var h = ctx.Context.Response.Headers;
            if (ctx.Context.Request.Path.StartsWithSegments("/assets"))
                h.CacheControl = "public, max-age=31536000, immutable";
            // /tv/: the TV app's update bundle (manifest.json, app.js, app.css). Not hashed
            // names, so revalidate every time; the TV fetches it from file:// (CORS above).
            else if (ctx.File.Name == "index.html" || ctx.Context.Request.Path.StartsWithSegments("/tv"))
                h.CacheControl = "no-cache";
        },
    });
}

app.MapTransitAuth();
// GET /tv/preview.json + /tv/preview/img/{id}.jpg: the TV home bar tiles (gated like /api; the .wgt sends ?k=).
app.MapPreview();

var api = app.MapGroup("/api");
api.MapGet("/config", () => new ConfigResponse(true, true, TerminalOptions.Version, opts.JellyfinUrl));
api.MapGet("/health", () => new HealthResponse(true));

// Header token everywhere; media routes (a <video> cannot send headers) also accept ?token=.
static Func<EndpointFilterInvocationContext, EndpointFilterDelegate, ValueTask<object?>> Auth(bool allowQueryToken) => async (ctx, next) =>
{
    var http = ctx.HttpContext;
    var token = http.Request.Headers["X-Terminal-Token"].ToString();
    // Deprecated: clients from before the rename (when the app was called Reel) send X-Reel-Token.
    if (token.Length == 0) token = http.Request.Headers["X-Reel-Token"].ToString();
    if (token.Length == 0 && allowQueryToken) token = http.Request.Query["token"].ToString();
    if (token.Length == 0 || token.Length > 4096) return Results.Json(new ErrorResponse("unauthorized"), TerminalJson.Default.ErrorResponse, statusCode: 401);
    try
    {
        var user = await http.RequestServices.GetRequiredService<ITokenValidator>().ValidateAsync(token, http.RequestAborted);
        if (user is null) return Results.Json(new ErrorResponse("unauthorized"), TerminalJson.Default.ErrorResponse, statusCode: 401);
        http.Items["user"] = user;
        http.Items["token"] = token;
    }
    catch (JellyfinUnreachableException)
    {
        return Results.Json(new ErrorResponse("jellyfin unreachable"), TerminalJson.Default.ErrorResponse, statusCode: 502);
    }
    return await next(ctx);
};

var authed = api.MapGroup("");
authed.AddEndpointFilter(Auth(allowQueryToken: false));
var media = api.MapGroup("");
media.AddEndpointFilter(Auth(allowQueryToken: true));

IResult Bad(string why) => Results.Json(new ErrorResponse(why), TerminalJson.Default.ErrorResponse, statusCode: 400);
IResult Error(int status, string why) => Results.Json(new ErrorResponse(why), TerminalJson.Default.ErrorResponse, statusCode: status);
static JellyfinUser User(HttpContext c) => (JellyfinUser)c.Items["user"]!;
static string UserId(HttpContext c) => User(c).Id;
static string Token(HttpContext c) => (string)c.Items["token"]!;
static bool ValidId(string? s) => Ids.Valid(s);
static bool ValidKind(string k) => k is "intro" or "credits";
static bool ValidPref(string? s) => s is not null && (s.Length == 0 || (s.Length is >= 2 and <= 8 && s.All(char.IsAsciiLetterLower)));

authed.MapGet("/skip", (Store store, string? itemId, string? seasonId) =>
{
    if (!ValidId(itemId) || (seasonId is not null && !ValidId(seasonId))) return Bad("invalid id");
    var season = seasonId is null ? new SkipSet(null, null) : store.GetSkip(true, seasonId);
    return Results.Json(new SkipResponse(season, store.GetSkip(false, itemId!)), TerminalJson.Default.SkipResponse);
});

foreach (var (route, isSeason) in new[] { ("season", true), ("item", false) })
{
    authed.MapPut($"/skip/{route}/{{id}}/{{kind}}", (HttpContext http, Store store, string id, string kind, MarkBody body) =>
    {
        if (!ValidId(id)) return Bad("invalid id");
        if (!ValidKind(kind)) return Bad("kind must be intro or credits");
        const long max = 86_400_000;
        if (body.A is not >= 0 or > max || body.B is not >= 0 or > max) return Bad($"a and b must be integers between 0 and {max}");
        store.SetSkip(isSeason, id, kind, (int)body.A!.Value, (int)body.B!.Value, UserId(http));
        return Results.NoContent();
    });
    authed.MapDelete($"/skip/{route}/{{id}}/{{kind}}", (Store store, string id, string kind) =>
    {
        if (!ValidId(id)) return Bad("invalid id");
        if (!ValidKind(kind)) return Bad("kind must be intro or credits");
        store.DeleteSkip(isSeason, id, kind);
        return Results.NoContent();
    });
}

authed.MapGet("/prefs", (HttpContext http, Store store) =>
    Results.Json(new PrefsResponse(store.GetPrefs(UserId(http))), TerminalJson.Default.PrefsResponse));

authed.MapPut("/prefs/library/{libraryId}", (HttpContext http, Store store, string libraryId, PrefBody body) =>
{
    if (!ValidId(libraryId)) return Bad("invalid id");
    if (!ValidPref(body.Audio) || !ValidPref(body.Subtitles)) return Bad("audio and subtitles must be empty or 2-8 lowercase letters");
    store.SetPref(UserId(http), libraryId, body.Audio!, body.Subtitles!);
    return Results.NoContent();
});

IResult Forbidden() => Error(403, "admin only");

authed.MapGet("/capabilities", (HttpContext http) =>
    Results.Json(new CapabilitiesResponse(opts.CanDelete, opts.CanYouTube, opts.CanYouTube, opts.CanAutoRemove, User(http).IsAdmin,
        opts.CanRequest, opts.CanTrending, opts.CanTranscode, opts.JellyfinApiKey is not null),
        TerminalJson.Default.CapabilitiesResponse));

// ---- Remote log from clients (TV diagnostics; RemoteLog.cs) ----

authed.MapRemoteLog();

// ---- Letterboxd sync (LetterboxdService.cs; admin except GET /letterboxd/entry/{tmdbId}) ----

authed.MapLetterboxd();
api.MapLetterboxdFeed(); // no Jellyfin token: Radarr calls it with the feed token

// ---- Settings (global; admins write) ----

authed.MapGet("/settings", (Store store) => Results.Json(store.GetSettings(), TerminalJson.Default.TerminalSettings));

authed.MapPut("/settings", (HttpContext http, Store store, JsonElement body) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    var error = SettingsUpdate.TryApply(store.GetSettings(), body, out var updated);
    if (error is not null) return Bad(error);
    store.SetSettings(updated);
    return Results.NoContent();
});

// ---- Hidden from Continue Watching (per user) ----

authed.MapGet("/hidden", (HttpContext http, Store store) => Results.Json(store.GetHidden(UserId(http)), TerminalJson.Default.ListHiddenEntry));

authed.MapPut("/hidden/{itemId}", (HttpContext http, Store store, string itemId) =>
{
    if (!ValidId(itemId)) return Bad("invalid id");
    store.SetHidden(UserId(http), itemId, DateTimeOffset.UtcNow);
    return Results.NoContent();
});

authed.MapDelete("/hidden/{itemId}", (HttpContext http, Store store, string itemId) =>
{
    if (!ValidId(itemId)) return Bad("invalid id");
    store.DeleteHidden(UserId(http), itemId);
    return Results.NoContent();
});

// ---- Keep (exempt from auto-remove; global) ----

authed.MapGet("/keep", (Store store) => Results.Json(store.GetKeep(), TerminalJson.Default.ListString));

authed.MapPut("/keep/{itemId}", (HttpContext http, Store store, string itemId) =>
{
    if (!ValidId(itemId)) return Bad("invalid id");
    store.SetKeep(itemId, UserId(http));
    return Results.NoContent();
});

authed.MapDelete("/keep/{itemId}", (Store store, string itemId) =>
{
    if (!ValidId(itemId)) return Bad("invalid id");
    store.DeleteKeep(itemId);
    return Results.NoContent();
});

// ---- Delete through Radarr/Sonarr (admins) ----

authed.MapPost("/delete/{itemId}", async (HttpContext http, DeleteService deleter, string itemId, string? scope) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (!ValidId(itemId)) return Bad("invalid id");
    scope ??= "item";
    if (scope is not ("item" or "season" or "series" or "watched")) return Bad("scope must be item, season, series or watched");
    if (!opts.CanDelete) return Error(501, "Neither Radarr nor Sonarr is configured");
    try
    {
        var outcome = await deleter.DeleteAsync(itemId, scope, User(http), Token(http), http.RequestAborted);
        return outcome.Status == 200
            ? Results.Json(new DeleteResponse(outcome.Deleted, outcome.Message), TerminalJson.Default.DeleteResponse)
            : Error(outcome.Status, outcome.Message);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

// ---- Library scan (admins) ----

authed.MapPost("/library/refresh", async (HttpContext http, JellyfinApi jf) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    return await jf.RefreshLibraryAsync(jf.ApiKey ?? Token(http), http.RequestAborted)
        ? Results.Json(new LibraryScanResponse(true, 0), TerminalJson.Default.LibraryScanResponse)
        : Error(502, "Jellyfin did not start the scan");
});

authed.MapGet("/library/refresh", async (HttpContext http, JellyfinApi jf) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    try
    {
        var task = (await jf.GetScheduledTasksAsync(jf.ApiKey ?? Token(http), http.RequestAborted)).FirstOrDefault(t => t.Key == "RefreshLibrary");
        var running = task?.State is "Running" or "Cancelling";
        int? progress = task?.CurrentProgressPercentage is { } p ? (int)Math.Clamp(Math.Round(p), 0, 100) : null;
        return Results.Json(new LibraryScanResponse(running, progress), TerminalJson.Default.LibraryScanResponse);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

// ---- Transcode status (Unmanic) ----

authed.MapGet("/transcode/{itemId}", async (HttpContext http, JellyfinApi jf, TranscodeService transcode, string itemId) =>
{
    if (!ValidId(itemId)) return Bad("invalid id");
    if (!opts.CanTranscode) return Error(501, "UNMANIC_URL is not configured");
    try
    {
        var result = await transcode.StatusAsync(itemId, jf.ApiKey ?? Token(http), http.RequestAborted);
        return result is null ? Error(404, "Item not found in Jellyfin") : Results.Json(result, TerminalJson.Default.TranscodeResponse);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

// ---- Add movies and series through Radarr/Sonarr (admins) ----

authed.MapGet("/discover/search", async (HttpContext http, RequestService requests, string? q) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    q = q?.Trim();
    if (q is not { Length: >= 2 and <= 100 } || q.Any(char.IsControl)) return Bad("q must be 2-100 characters");
    if (!opts.CanRequest) return Error(501, "Neither Radarr nor Sonarr is configured");
    try
    {
        return Results.Json(new DiscoverResponse(await requests.SearchAsync(q, http.RequestAborted)), TerminalJson.Default.DiscoverResponse);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

authed.MapGet("/discover/trending", async (HttpContext http, RequestService requests, Store store, string? kind) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (kind is not ("movie" or "series" or "anime")) return Bad("kind must be movie, series or anime");
    if (!opts.CanTrending) return Error(501, "Trending needs TMDB_API_KEY and Radarr or Sonarr");
    if (kind == "movie" ? !requests.HasRadarr : !requests.HasSonarr) return Error(501, $"{(kind == "movie" ? "Radarr" : "Sonarr")} is not configured");
    try
    {
        var items = DiscoverMap.WithoutDismissed(await requests.TrendingAsync(kind, http.RequestAborted), store.DismissedKeys(UserId(http)));
        return Results.Json(new DiscoverResponse(items), TerminalJson.Default.DiscoverResponse);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

// ---- Streaming services, ratings and providers per title (RequestService.Providers.cs) ----

authed.MapGet("/streaming/services", async (HttpContext http, RequestService requests) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (!requests.HasTmdb) return Error(501, "The streaming service list needs TMDB_API_KEY");
    try
    {
        return Results.Json(await requests.StreamingServicesAsync(http.RequestAborted), TerminalJson.Default.ListStreamingService);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

const int MaxLookup = 200;

// Any signed-in user (library grids): cache-first, so it answers at once; unknown titles fill in on a later call.
authed.MapPost("/titles/lookup", async (HttpContext http, RequestService requests, TitleLookupBody body) =>
{
    if (body.Items is not { } items) return Bad("items must be a list");
    if (items.Count > MaxLookup) return Bad($"at most {MaxLookup} items");
    var titles = new List<(string Kind, int TmdbId)>(items.Count);
    foreach (var item in items)
    {
        if (item?.Kind is not ("movie" or "series")) return Bad("kind must be movie or series");
        if (item.TmdbId is not (>= 1 and <= 100000000)) return Bad("tmdbId must be 1 to 100000000");
        titles.Add((item.Kind, item.TmdbId.Value));
    }
    return Results.Json(await requests.LookupTitlesAsync(titles, http.RequestAborted), TerminalJson.Default.ListTitleLookupItem);
});

authed.MapGet("/titles/{kind}/{tmdbId}", async (HttpContext http, RequestService requests, string kind, int tmdbId) =>
{
    if (kind is not ("movie" or "series")) return Bad("kind must be movie or series");
    if (tmdbId is < 1 or > 100000000) return Bad("tmdbId must be 1 to 100000000");
    return Results.Json(await requests.TitleInfoAsync(kind, tmdbId, http.RequestAborted), TerminalJson.Default.TitleInfo);
});

// ---- Dismissed discover titles (per user, any signed-in user) ----

authed.MapGet("/discover/dismissed", (HttpContext http, Store store) =>
    Results.Json(store.GetDismissed(UserId(http)), TerminalJson.Default.ListDismissedEntry));

authed.MapPut("/discover/dismissed", (HttpContext http, Store store, DismissBody body) =>
{
    if (body.Kind is not ("movie" or "series")) return Bad("kind must be movie or series");
    if (body.TmdbId is not (>= 1 and <= 100000000)) return Bad("tmdbId must be 1 to 100000000");
    if (body.Reason is not ("watched" or "not_interested")) return Bad("reason must be watched or not_interested");
    var title = body.Title?.Trim();
    if (string.IsNullOrEmpty(title) || title.Length > 300 || title.Any(char.IsControl)) return Bad("title must be 1 to 300 characters");
    if (body.Year is { } y && (y < 1800 || y > 2200)) return Bad("year must be 1800 to 2200");
    var poster = body.PosterUrl is { Length: <= 500 } p ? DiscoverMap.Https(p) : null;
    var uid = UserId(http);
    store.AddDismissed(uid, new DismissedEntry(body.Kind, body.TmdbId.Value, body.Reason, title, body.Year, poster, body.Anime ?? false,
        DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")));
    return Results.NoContent();
});

authed.MapDelete("/discover/dismissed/{kind}/{tmdbId}", (HttpContext http, Store store, string kind, int tmdbId) =>
{
    if (kind is not ("movie" or "series")) return Bad("kind must be movie or series");
    if (tmdbId is < 1 or > 100000000) return Bad("tmdbId must be 1 to 100000000");
    var uid = UserId(http);
    store.RemoveDismissed(uid, kind, tmdbId);
    return Results.NoContent();
});

// A title by kind and ids: null when valid, else the 400 message.
static string? CheckTitle(string? kind, int? tmdbId, int? tvdbId)
{
    if (kind is not ("movie" or "series")) return "kind must be movie or series";
    if (tmdbId is <= 0 || tvdbId is <= 0) return "ids must be positive integers";
    if (kind == "movie" && tmdbId is null) return "a movie needs tmdbId";
    if (kind == "series" && tmdbId is null && tvdbId is null) return "a series needs tvdbId or tmdbId";
    return null;
}

IResult? ArrMissing(RequestService requests, string kind) =>
    (kind == "movie" ? requests.HasRadarr : requests.HasSonarr) ? null : Error(501, $"{(kind == "movie" ? "Radarr" : "Sonarr")} is not configured");

authed.MapPost("/request", async (HttpContext http, Store store, RequestService requests, RequestBody body) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (CheckTitle(body.Kind, body.TmdbId, body.TvdbId) is { } why) return Bad(why);
    var (seasonError, mode, picked) = RequestParse.Seasons(body.Kind, body.Monitor, body.Seasons);
    if (seasonError is not null) return Bad(seasonError);
    if (ArrMissing(requests, body.Kind!) is { } missing) return missing;
    try
    {
        var outcome = await requests.AddAsync(body.Kind!, body.TmdbId, body.TvdbId, mode, picked, store.GetSettings(), http.RequestAborted);
        return outcome.Added is { } added ? Results.Json(added, TerminalJson.Default.RequestResponse) : Error(outcome.Status, outcome.Message);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

authed.MapPost("/request/cancel", async (HttpContext http, RequestService requests, RequestBody body) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (CheckTitle(body.Kind, body.TmdbId, body.TvdbId) is { } why) return Bad(why);
    if (!opts.CanRequest) return Error(501, "Neither Radarr nor Sonarr is configured");
    if (ArrMissing(requests, body.Kind!) is { } missing) return missing;
    try
    {
        var outcome = await requests.CancelAsync(body.Kind!, body.TmdbId, body.TvdbId, http.RequestAborted);
        return outcome.Value is { } done ? Results.Json(done, TerminalJson.Default.CancelResponse) : Error(outcome.Status, outcome.Message);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

authed.MapGet("/discover/downloads", async (HttpContext http, RequestService requests) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (!opts.CanRequest) return Error(501, "Neither Radarr nor Sonarr is configured");
    try
    {
        return Results.Json(new DiscoverResponse(await requests.DownloadsAsync(http.RequestAborted)), TerminalJson.Default.DiscoverResponse);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

authed.MapGet("/discover/detail", async (HttpContext http, RequestService requests, string? kind, int? tmdbId, int? tvdbId) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (CheckTitle(kind, tmdbId, tvdbId) is { } why) return Bad(why);
    if (!opts.CanRequest) return Error(501, "Neither Radarr nor Sonarr is configured");
    if (ArrMissing(requests, kind!) is { } missing) return missing;
    try
    {
        var outcome = await requests.DetailAsync(kind!, tmdbId, tvdbId, http.RequestAborted);
        return outcome.Value is { } detail ? Results.Json(detail, TerminalJson.Default.DiscoverDetail) : Error(outcome.Status, outcome.Message);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

authed.MapGet("/discover/recaps", async (HttpContext http, RequestService requests, int? tmdbId, int? tvdbId, int? season) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (CheckTitle("series", tmdbId, tvdbId) is { } why) return Bad(why);
    if (season is < 0 or > 1000) return Bad("invalid season");
    if (!opts.CanRequest) return Error(501, "Neither Radarr nor Sonarr is configured");
    if (ArrMissing(requests, "series") is { } missing) return missing;
    if (!opts.CanYouTube) return Error(501, "YT_RESOLVER_URL is not configured");
    try
    {
        var outcome = await requests.RecapsAsync(tmdbId, tvdbId, season, http.RequestAborted);
        return outcome.Value is { } recaps ? Results.Json(recaps, TerminalJson.Default.ListRecapVideo) : Error(outcome.Status, outcome.Message);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

authed.MapGet("/request/options", async (HttpContext http, Store store, RequestService requests) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (!opts.CanRequest) return Error(501, "Neither Radarr nor Sonarr is configured");
    try
    {
        return Results.Json(await requests.OptionsAsync(store.GetSettings(), http.RequestAborted), TerminalJson.Default.RequestOptionsResponse);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

// ---- Auto-remove preview and log (admins) ----

authed.MapGet("/removals/pending", async (HttpContext http, Store store, AutoRemover remover) =>
{
    if (!User(http).IsAdmin) return Forbidden();
    if (!opts.CanAutoRemove) return Error(501, "Auto-remove needs JELLYFIN_API_KEY and Radarr or Sonarr");
    try
    {
        var plan = await remover.PlanAsync(store.GetSettings(), http.RequestAborted) ?? [];
        var list = plan.Select(c => new PendingRemoval(c.Item.Id, DeleteService.Title(c.Item), c.Kind,
            Iso.Format(c.WatchedAt), Iso.Format(c.RemoveAt), c.Kept)).ToList();
        return Results.Json(list, TerminalJson.Default.ListPendingRemoval);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

authed.MapGet("/removals/log", (HttpContext http, Store store) =>
    User(http).IsAdmin ? Results.Json(store.GetRemovalLog(100), TerminalJson.Default.ListRemovalLogEntry) : Forbidden());

// ---- Trailers and recaps ----

authed.MapGet("/trailers/{itemId}", async (HttpContext http, JellyfinApi jf, string itemId) =>
{
    if (!ValidId(itemId)) return Bad("invalid id");
    try
    {
        var item = await jf.GetItemAsync(itemId, Token(http), UserId(http), "RemoteTrailers,LocalTrailerCount", http.RequestAborted);
        if (item is null) return Error(404, "Item not found in Jellyfin");
        return Results.Json(new TrailersResponse(item.LocalTrailerCount ?? 0, YouTube.Trailers(item.RemoteTrailers)), TerminalJson.Default.TrailersResponse);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

authed.MapGet("/recap/{seriesId}", async (HttpContext http, JellyfinApi jf, YtResolver yt, string seriesId, int? season) =>
{
    if (!ValidId(seriesId)) return Bad("invalid id");
    if (season is < 0 or > 1000) return Bad("invalid season");
    if (!opts.CanYouTube) return Error(501, "YT_RESOLVER_URL is not configured");
    try
    {
        var item = await jf.GetItemAsync(seriesId, Token(http), UserId(http), null, http.RequestAborted);
        if (item is null) return Error(404, "Item not found in Jellyfin");
        var name = item.Type == "Series" ? item.Name : item.SeriesName ?? item.Name;
        if (string.IsNullOrWhiteSpace(name)) return Error(404, "Item has no series name");
        var results = await yt.SearchAsync(YouTube.RecapQuery(name, season), 8, http.RequestAborted);
        return Results.Json(YouTube.PickRecaps(results), TerminalJson.Default.ListRecapVideo);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
});

media.MapGet("/yt/stream/{youtubeId}", async (HttpContext http, Store store, YtResolver yt, string youtubeId, string? q) =>
{
    if (!YouTube.IsValidId(youtubeId)) return Bad("invalid YouTube id");
    q ??= store.GetSettings().TrailerQuality;
    if (q is not ("2160" or "1080" or "720" or "low")) return Bad("q must be 2160, 1080, 720 or low");
    if (!opts.CanYouTube) return Error(501, "YT_RESOLVER_URL is not configured");
    HttpResponseMessage upstream;
    try
    {
        upstream = await yt.OpenStreamAsync(youtubeId, q, http.Request.Headers.Range.ToString(), http.Request.Headers.IfRange.ToString(), http.RequestAborted);
    }
    catch (UpstreamException e)
    {
        return Error(502, e.Message);
    }
    if (upstream.IsSuccessStatusCode || upstream.StatusCode == System.Net.HttpStatusCode.RequestedRangeNotSatisfiable)
        return new StreamProxyResult(upstream);
    // Pass yt-resolver's own reason on (the TV shows it): 422 = no H.264 + AAC version of the video.
    using (upstream)
    {
        var status = (int)upstream.StatusCode;
        string body;
        try { body = await upstream.Content.ReadAsStringAsync(http.RequestAborted); }
        catch (Exception e) when (e is HttpRequestException or IOException) { body = ""; }
        return Error(YouTube.StreamErrorStatus(status), YouTube.ResolverErrorText(body) ?? $"yt-resolver answered {status}");
    }
});

app.MapFallback("/api/{**rest}", () => Results.Json(new ErrorResponse("not found"), TerminalJson.Default.ErrorResponse, statusCode: 404));

var index = Path.Combine(opts.WebDir, "index.html");
app.MapFallback((HttpContext http) =>
{
    if (!HttpMethods.IsGet(http.Request.Method) || http.Request.Path.StartsWithSegments("/assets") || http.Request.Path.StartsWithSegments("/tv")) return Results.NotFound();
    if (!File.Exists(index)) return Results.Text("Terminal companion server is running, but no web client was found (TERMINAL_WEB).\n");
    http.Response.Headers.CacheControl = "no-cache";
    return Results.File(index, "text/html");
});

app.Run();

public partial class Program;

