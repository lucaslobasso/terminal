using System.Text.Json.Serialization;

namespace Reel.Server;

public sealed record ConfigResponse(bool Reel, string Version, string JellyfinUrl);
public sealed record HealthResponse(bool Ok);
public sealed record ErrorResponse(string Error);

public sealed record Mark(int A, int B);
public sealed record SkipSet(Mark? Intro, Mark? Credits);
public sealed record SkipResponse(SkipSet Season, SkipSet Item);
// Nullable members so a missing field is a 400 instead of a silent 0.
public sealed record MarkBody(long? A, long? B);

public sealed record LibraryPref(string Audio, string Subtitles);
public sealed record PrefsResponse(Dictionary<string, LibraryPref> Libraries);
public sealed record PrefBody(string? Audio, string? Subtitles);

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(ConfigResponse))]
[JsonSerializable(typeof(HealthResponse))]
[JsonSerializable(typeof(ErrorResponse))]
[JsonSerializable(typeof(SkipResponse))]
[JsonSerializable(typeof(MarkBody))]
[JsonSerializable(typeof(PrefsResponse))]
[JsonSerializable(typeof(PrefBody))]
internal sealed partial class ReelJson : JsonSerializerContext;

