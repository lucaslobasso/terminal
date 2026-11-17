using Microsoft.AspNetCore.Cors.Infrastructure;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.Extensions.FileProviders;
using Reel.Server;

var builder = WebApplication.CreateSlimBuilder(args);
var opts = ReelOptions.From(builder.Configuration);

builder.WebHost.UseUrls($"http://0.0.0.0:{opts.Port}");
builder.Logging.SetMinimumLevel(LogLevel.Warning);
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.TypeInfoResolverChain.Insert(0, ReelJson.Default));
builder.Services.AddCors();
builder.Services.AddSingleton(opts);
builder.Services.AddSingleton(new Store(opts.DataDir));
builder.Services.AddSingleton<ITokenValidator>(_ =>
    new JellyfinTokenValidator(new HttpClient { Timeout = TimeSpan.FromSeconds(5) }, opts.JellyfinInternalUrl));

var app = builder.Build();
var webFound = Directory.Exists(opts.WebDir);
Console.WriteLine($"Reel companion {ReelOptions.Version}: port {opts.Port}, jellyfin {opts.JellyfinUrl}, data {opts.DataDir}, web {(webFound ? opts.WebDir : "not found")}");

app.UseCors(p => p.AllowAnyOrigin().WithMethods("GET", "PUT", "DELETE", "OPTIONS").WithHeaders("Content-Type", "X-Reel-Token"));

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
            else if (ctx.File.Name == "index.html")
                h.CacheControl = "no-cache";
        },
    });
}

var api = app.MapGroup("/api");
api.MapGet("/config", () => new ConfigResponse(true, ReelOptions.Version, opts.JellyfinUrl));
api.MapGet("/health", () => new HealthResponse(true));

var authed = api.MapGroup("");
authed.AddEndpointFilter(async (ctx, next) =>
{
    var http = ctx.HttpContext;
    var token = http.Request.Headers["X-Reel-Token"].ToString();
    if (token.Length == 0 || token.Length > 4096) return Results.Json(new ErrorResponse("unauthorized"), ReelJson.Default.ErrorResponse, statusCode: 401);
    try
    {
        var userId = await http.RequestServices.GetRequiredService<ITokenValidator>().ValidateAsync(token, http.RequestAborted);
        if (userId is null) return Results.Json(new ErrorResponse("unauthorized"), ReelJson.Default.ErrorResponse, statusCode: 401);
        http.Items["userId"] = userId;
    }
    catch (JellyfinUnreachableException)
    {
        return Results.Json(new ErrorResponse("jellyfin unreachable"), ReelJson.Default.ErrorResponse, statusCode: 502);
    }
    return await next(ctx);
});

IResult Bad(string why) => Results.Json(new ErrorResponse(why), ReelJson.Default.ErrorResponse, statusCode: 400);
static string UserId(HttpContext c) => (string)c.Items["userId"]!;
static bool ValidId(string? s) => s is { Length: >= 1 and <= 64 } && s.All(ch => char.IsAsciiLetterOrDigit(ch) || ch == '-');
static bool ValidKind(string k) => k is "intro" or "credits";
static bool ValidPref(string? s) => s is not null && (s.Length == 0 || (s.Length is >= 2 and <= 8 && s.All(char.IsAsciiLetterLower)));

authed.MapGet("/skip", (Store store, string? itemId, string? seasonId) =>
{
    if (!ValidId(itemId) || (seasonId is not null && !ValidId(seasonId))) return Bad("invalid id");
    var season = seasonId is null ? new SkipSet(null, null) : store.GetSkip(true, seasonId);
    return Results.Json(new SkipResponse(season, store.GetSkip(false, itemId!)), ReelJson.Default.SkipResponse);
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
    Results.Json(new PrefsResponse(store.GetPrefs(UserId(http))), ReelJson.Default.PrefsResponse));

authed.MapPut("/prefs/library/{libraryId}", (HttpContext http, Store store, string libraryId, PrefBody body) =>
{
    if (!ValidId(libraryId)) return Bad("invalid id");
    if (!ValidPref(body.Audio) || !ValidPref(body.Subtitles)) return Bad("audio and subtitles must be empty or 2-8 lowercase letters");
    store.SetPref(UserId(http), libraryId, body.Audio!, body.Subtitles!);
    return Results.NoContent();
});

app.MapFallback("/api/{**rest}", () => Results.Json(new ErrorResponse("not found"), ReelJson.Default.ErrorResponse, statusCode: 404));

var index = Path.Combine(opts.WebDir, "index.html");
app.MapFallback((HttpContext http) =>
{
    if (!HttpMethods.IsGet(http.Request.Method) || http.Request.Path.StartsWithSegments("/assets")) return Results.NotFound();
    if (!File.Exists(index)) return Results.Text("Reel companion server is running, but no web client was found (REEL_WEB).\n");
    http.Response.Headers.CacheControl = "no-cache";
    return Results.File(index, "text/html");
});

app.Run();

public partial class Program;

