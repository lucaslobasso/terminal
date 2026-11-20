using System.Net;
using System.Text;

namespace Terminal.Server.Tests;

public sealed record FakeCall(HttpMethod Method, string Url, string? Body, string? Auth, string? ApiKey, string? Range, string? ResolverToken);

/// <summary>
/// In-memory upstream. Routes match the full URL exactly, or as a prefix when registered with a trailing '*'.
/// Unmatched requests answer 599 so a test notices; nothing ever leaves the process.
/// </summary>
public sealed class FakeHttp : HttpMessageHandler
{
    private readonly List<(HttpMethod Method, string Url, Func<HttpRequestMessage, HttpResponseMessage> Respond)> _routes = [];
    private readonly object _lock = new();
    public List<FakeCall> Calls { get; } = [];

    public FakeHttp On(HttpMethod method, string url, Func<HttpRequestMessage, HttpResponseMessage> respond)
    {
        lock (_lock) _routes.Insert(0, (method, url, respond)); // later registrations win
        return this;
    }

    public FakeHttp Json(HttpMethod method, string url, string json, HttpStatusCode status = HttpStatusCode.OK) =>
        On(method, url, _ => new HttpResponseMessage(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") });

    public FakeHttp Get(string url, string json) => Json(HttpMethod.Get, url, json);
    public FakeHttp Status(HttpMethod method, string url, HttpStatusCode status) => On(method, url, _ => new HttpResponseMessage(status));

    public IEnumerable<FakeCall> CallsTo(HttpMethod method, string urlPrefix) =>
        Calls.Where(c => c.Method == method && c.Url.StartsWith(urlPrefix, StringComparison.Ordinal));

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var url = request.RequestUri!.AbsoluteUri;
        var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
        string? H(string name) => request.Headers.TryGetValues(name, out var v) ? string.Join(",", v) : null;
        lock (_lock)
        {
            Calls.Add(new FakeCall(request.Method, url, body, H("Authorization"), H("X-Api-Key"), H("Range"), H("X-Resolver-Token")));
            foreach (var (m, u, respond) in _routes)
                if (m == request.Method && (u.EndsWith('*') ? url.StartsWith(u[..^1], StringComparison.Ordinal) : url == u))
                    return respond(request);
        }
        return new HttpResponseMessage((HttpStatusCode)599) { Content = new StringContent($"unmatched {request.Method} {url}") };
    }
}
