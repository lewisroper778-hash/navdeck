using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace NavdeckEfb;

// The other NAVDECK pilots on the live map. While this pilot is flying, every 15 seconds the app sends its position
// (pilot name, flight number, aircraft, route, position, height, speed and heading; nothing else) to the NAVDECK
// receiver on the TrueNAS server, and reads back everyone else's latest position. The receiver keeps positions in
// memory only and forgets a pilot two minutes after their last report. Same address and key as the PDF upload.
internal sealed class LiveTraffic : IDisposable
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    private readonly Store _store;
    private readonly Func<JsonObject> _telemetry;
    private readonly string? _base, _key;
    private readonly string _id;
    private readonly CancellationTokenSource _stop = new();
    private JsonArray _pilots = new();
    private DateTime _fetched = DateTime.MinValue;
    private Task? _loop;

    public LiveTraffic(Store store, Func<JsonObject> telemetry, string? url, string? key)
    {
        _store = store;
        _telemetry = telemetry;
        if (Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps && key is { Length: >= 24 })
        {
            _base = $"{u.Scheme}://{u.Authority}/live";
            _key = key;
        }
        _id = LoadId(store.DataDir);
    }

    public bool Available => _base is not null;

    // A random id for this installation, so the receiver can tell pilots apart and the app can leave itself out.
    private static string LoadId(string dir)
    {
        var file = Path.Combine(dir, "live-id.txt");
        try
        {
            if (File.Exists(file) && File.ReadAllText(file).Trim() is { Length: >= 12 } saved) return saved;
            var id = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(9)).ToLowerInvariant();
            File.WriteAllText(file, id);
            return id;
        }
        catch { return "tmp" + Environment.TickCount64.ToString("x"); }
    }

    public void Start()
    {
        if (_base is null) return;
        _loop = Task.Run(async () =>
        {
            while (!_stop.IsCancellationRequested)
            {
                try { await TickAsync(_stop.Token); } catch (Exception ex) when (ex is not OperationCanceledException) { /* try again next time */ }
                try { await Task.Delay(TimeSpan.FromSeconds(15), _stop.Token); } catch (OperationCanceledException) { break; }
            }
        });
    }

    private async Task TickAsync(CancellationToken token)
    {
        var t = _telemetry();
        var share = J.Bool(_store.Settings["shareLive"], true);
        JsonObject? flight;
        lock (_store.Gate) flight = (JsonObject?)_store.Flight.DeepClone();
        var flying = J.Bool(t["connected"], false) && J.Bool(t["hasPosition"], false) && flight is not null
                     && !string.IsNullOrEmpty(J.Str(flight["dep"])) && flight["closed"] is null && (J.Num(t["gsKt"]) ?? 0) > 1;
        if (share && flying)
        {
            var me = new JsonObject
            {
                ["id"] = _id,
                ["name"] = Clip(J.Str(_store.Settings["picName"]), 40),
                ["callsign"] = Clip(J.Str(flight!["callsign"]) is { Length: > 0 } cs ? cs : J.Str(flight["flightNo"]), 12),
                ["aircraft"] = Clip(J.Str(flight["type"]), 8),
                ["dep"] = Clip(J.Str(flight["dep"]), 4),
                ["arr"] = Clip(J.Str((flight["diversion"] as JsonObject)?["to"]) is { Length: > 0 } d ? d : J.Str(flight["arr"]), 4),
                ["lat"] = J.Num(t["lat"]), ["lon"] = J.Num(t["lon"]), ["altFt"] = J.Num(t["altFt"]), ["gsKt"] = J.Num(t["gsKt"]), ["hdg"] = J.Num(t["hdg"]),
                ["onGround"] = J.Bool(t["onGround"], false),
            };
            using var post = new HttpRequestMessage(HttpMethod.Post, _base) { Content = new StringContent(me.ToJsonString(), Encoding.UTF8, "application/json") };
            post.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _key);
            using var sent = await Http.SendAsync(post, token);
        }
        using var get = new HttpRequestMessage(HttpMethod.Get, _base);
        get.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _key);
        using var res = await Http.SendAsync(get, token);
        if (!res.IsSuccessStatusCode) return;
        var list = JsonNode.Parse(await res.Content.ReadAsStringAsync(token))?["pilots"] as JsonArray ?? new JsonArray();
        var others = new JsonArray();
        foreach (var p in list.OfType<JsonObject>()) if (J.Str(p["id"]) != _id) others.Add(p.DeepClone());
        lock (_stop) { _pilots = others; _fetched = DateTime.UtcNow; }
    }

    private static string Clip(string s, int n) => s.Length > n ? s[..n] : s;

    // For the web pages: the pilots seen in the last minute.
    public JsonObject Snapshot()
    {
        lock (_stop)
        {
            var fresh = DateTime.UtcNow - _fetched < TimeSpan.FromMinutes(1);
            return new JsonObject { ["available"] = _base is not null, ["pilots"] = fresh ? _pilots.DeepClone() : new JsonArray() };
        }
    }

    public void Dispose()
    {
        _stop.Cancel();
        try { _loop?.Wait(2000); } catch { /* stopping */ }
        _stop.Dispose();
    }
}
