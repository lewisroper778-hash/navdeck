using System.Net.Security;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Text.Json.Nodes;

namespace NavdeckEfb;

// Twitch chat bot: posts flight updates (pushback, airborne, landed, on blocks) in the streamer's own Twitch chat.
//
// Sign-in uses Twitch's device code flow: the pilot taps "Connect Twitch", opens twitch.tv/activate on any device
// and types the code shown. NAVDECK then holds a token that can only read and send chat messages. The token and
// refresh token stay on this PC (twitch.json in the data folder); they are never sent to the iPad or anywhere else.
//
// The Twitch application's client ID comes from the build (GitHub secret EFB_TWITCH_CLIENT_ID) or from Settings.
// A client ID is public by design (it is not a password), so it may be shown and typed in.
internal sealed class TwitchClient : IDisposable
{
    private const string Scopes = "chat:read chat:edit";
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };

    private readonly Store _store;
    private readonly string _file;
    private readonly CancellationTokenSource _stop = new();
    private readonly SemaphoreSlim _wake = new(0);
    private readonly Queue<string> _queue = new();
    private readonly object _gate = new();
    private JsonObject _auth;
    private (string DeviceCode, DateTime Expires, int Interval)? _pending;

    public string Status { get; private set; } = "off";
    public string Login => J.Str(_auth["login"]);
    public DateTime? LastSent { get; private set; }

    public TwitchClient(Store store)
    {
        _store = store;
        _file = Path.Combine(store.DataDir, "twitch.json");
        try { _auth = File.Exists(_file) ? JsonNode.Parse(File.ReadAllText(_file)) as JsonObject ?? new() : new(); }
        catch (Exception) { _auth = new(); }
    }

    public static string BuiltInClientId =>
        typeof(TwitchClient).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>().FirstOrDefault(a => a.Key == "TwitchClientId")?.Value ?? "";

    public string ClientId => J.Str(_store.Settings["twitchClientId"]).Trim() is { Length: > 10 } own ? own : BuiltInClientId;
    public bool Available => ClientId.Length > 10;
    public bool Connected => J.Str(_auth["access"]).Length > 0;
    public string Channel => (J.Str(_store.Settings["twitchChannel"]).Trim().TrimStart('#') is { Length: > 0 } c ? c : Login).ToLowerInvariant();

    public JsonObject Info() => new()
    {
        ["available"] = Available,
        ["connected"] = Connected,
        ["login"] = Login,
        ["channel"] = Channel,
        ["status"] = Status,
        ["lastSent"] = LastSent is { } t ? J.Iso(t) : null,
        ["builtInClientId"] = BuiltInClientId.Length > 10,
    };

    // ---------------------------------------------------------------- sign-in (device code flow)

    public async Task<JsonObject> StartLoginAsync(CancellationToken token)
    {
        if (!Available) return new JsonObject { ["error"] = "Twitch is not set up in this version: enter the Twitch client ID in Settings." };
        using var res = await Http.PostAsync("https://id.twitch.tv/oauth2/device",
            new FormUrlEncodedContent(new Dictionary<string, string> { ["client_id"] = ClientId, ["scopes"] = Scopes }), token);
        var body = JsonNode.Parse(await res.Content.ReadAsStringAsync(token)) as JsonObject;
        if (!res.IsSuccessStatusCode || body is null || J.Str(body["device_code"]).Length == 0)
            return new JsonObject { ["error"] = "Twitch did not start the sign-in: " + (J.Str(body?["message"]) is { Length: > 0 } m ? m : res.StatusCode.ToString()) };
        _pending = (J.Str(body["device_code"]), DateTime.UtcNow.AddSeconds(J.Num(body["expires_in"]) ?? 1800), (int)(J.Num(body["interval"]) ?? 5));
        Status = "waiting for sign-in";
        _ = Task.Run(() => PollLoginAsync(_stop.Token));
        return new JsonObject { ["ok"] = true, ["code"] = J.Str(body["user_code"]), ["url"] = J.Str(body["verification_uri"]) is { Length: > 0 } u ? u : "https://www.twitch.tv/activate" };
    }

    private async Task PollLoginAsync(CancellationToken token)
    {
        while (_pending is { } p && DateTime.UtcNow < p.Expires && !token.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromSeconds(Math.Max(5, p.Interval)), token);
            try
            {
                using var res = await Http.PostAsync("https://id.twitch.tv/oauth2/token", new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["client_id"] = ClientId, ["scopes"] = Scopes, ["device_code"] = p.DeviceCode,
                    ["grant_type"] = "urn:ietf:params:oauth:grant-type:device_code",
                }), token);
                var body = JsonNode.Parse(await res.Content.ReadAsStringAsync(token)) as JsonObject;
                if (res.IsSuccessStatusCode && J.Str(body?["access_token"]).Length > 0)
                {
                    _pending = null;
                    await SaveTokensAsync(body!, token);
                    _store.Notify("Twitch connected", $"Signed in as {Login}. Flight updates will be posted in #{Channel}.", "good");
                    _store.Broadcast(new JsonObject { ["t"] = "twitch", ["d"] = Info() });
                    Restart();
                    return;
                }
                if (J.Str(body?["message"]) is "authorization_pending" or "slow_down") continue;
                _pending = null;
                Status = "sign-in cancelled";
                _store.Broadcast(new JsonObject { ["t"] = "twitch", ["d"] = Info() });
                return;
            }
            catch (Exception) when (!token.IsCancellationRequested) { /* try again */ }
        }
        if (_pending is not null) { _pending = null; Status = "sign-in timed out"; }
    }

    private async Task SaveTokensAsync(JsonObject body, CancellationToken token)
    {
        var access = J.Str(body["access_token"]);
        var login = await ValidateAsync(access, token) ?? Login;
        lock (_gate)
        {
            _auth = new JsonObject { ["access"] = access, ["refresh"] = J.Str(body["refresh_token"]), ["login"] = login };
            File.WriteAllText(_file, _auth.ToJsonString());
        }
    }

    // The account name the token belongs to, or null when the token is no longer valid.
    private static async Task<string?> ValidateAsync(string access, CancellationToken token)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, "https://id.twitch.tv/oauth2/validate");
        req.Headers.TryAddWithoutValidation("Authorization", "OAuth " + access);
        using var res = await Http.SendAsync(req, token);
        if (!res.IsSuccessStatusCode) return null;
        return J.Str((JsonNode.Parse(await res.Content.ReadAsStringAsync(token)) as JsonObject)?["login"]);
    }

    private async Task<bool> RefreshAsync(CancellationToken token)
    {
        var refresh = J.Str(_auth["refresh"]);
        if (refresh.Length == 0 || !Available) return false;
        using var res = await Http.PostAsync("https://id.twitch.tv/oauth2/token", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["client_id"] = ClientId, ["grant_type"] = "refresh_token", ["refresh_token"] = refresh,
        }), token);
        var body = JsonNode.Parse(await res.Content.ReadAsStringAsync(token)) as JsonObject;
        if (!res.IsSuccessStatusCode || J.Str(body?["access_token"]).Length == 0) return false;
        await SaveTokensAsync(body!, token);
        return true;
    }

    public void Disconnect()
    {
        lock (_gate)
        {
            _auth = new JsonObject();
            try { File.Delete(_file); } catch (Exception) { }
        }
        Status = "off";
        Restart();
        _store.Broadcast(new JsonObject { ["t"] = "twitch", ["d"] = Info() });
    }

    // ---------------------------------------------------------------- chat

    public static string? Message(string ev, JsonObject i)
    {
        string S(string k) => J.Str(i[k]);
        var flight = S("flightNo") is { Length: > 0 } fn ? fn : S("callsign");
        var route = $"{S("dep")}→{S("arr")}";
        var type = S("type").Length > 0 ? $" ({S("type")})" : "";
        return ev switch
        {
            "pushback" => $"✈️ {flight} {route}{type} is pushing back" + (S("pax").Length > 0 ? $" with {S("pax")} passengers" : "") + ". Seatbelts on!",
            "takeoff" => $"🛫 {flight} is airborne from {S("dep")}, heading for {S("arr")}.",
            "landing" => $"🛬 {flight} landed at {(S("runway").Length > 0 ? S("runway") : S("arr"))}" + (J.Num(i["rate"]) is { } r ? $": {r:0} fpm, {S("rating").ToLowerInvariant()}!" : "!") + (S("flightTime").Length > 0 ? $" Flight time {S("flightTime")}." : ""),
            "gatein" => $"🅿️ {flight} is on blocks at {S("arr")}" + (S("blockTime").Length > 0 ? $" after {S("blockTime")} block to block" : "") + ". Thanks for flying with us!",
            _ => null,
        };
    }

    public bool Enqueue(string ev, JsonObject info)
    {
        if (!Connected || !J.Bool(_store.Settings["twitchChat"], true)) return false;
        if (!J.Bool(_store.Settings["twitchEvent_" + ev], true)) return false;
        if (Message(ev, info) is not { } text) return false;
        lock (_queue) { _queue.Enqueue(text); while (_queue.Count > 10) _queue.Dequeue(); }
        _wake.Release();
        return true;
    }

    public async Task<string?> SendTestAsync()
    {
        if (!Connected) return "Connect Twitch first.";
        lock (_queue) _queue.Enqueue("👋 NAVDECK EFB is connected. Flight updates will appear here.");
        _wake.Release();
        await Task.CompletedTask;
        return null;
    }

    private CancellationTokenSource? _conn;
    private void Restart() { try { _conn?.Cancel(); } catch (ObjectDisposedException) { } _wake.Release(); }

    public void Start() => _ = Task.Run(() => LoopAsync(_stop.Token));

    private async Task LoopAsync(CancellationToken stop)
    {
        var backoff = 5;
        while (!stop.IsCancellationRequested)
        {
            if (!Connected || !J.Bool(_store.Settings["twitchChat"], true))
            {
                Status = Connected ? "paused" : "off";
                try { await _wake.WaitAsync(TimeSpan.FromSeconds(30), stop); } catch (OperationCanceledException) { return; }
                continue;
            }
            _conn = CancellationTokenSource.CreateLinkedTokenSource(stop);
            try
            {
                await RunConnectionAsync(_conn.Token);
                backoff = 5;
            }
            catch (Exception ex) when (!stop.IsCancellationRequested)
            {
                Status = ex is AuthException ? "sign-in expired" : "offline";
                TrackLog.Write("Twitch chat: " + ex.GetType().Name + (ex is AuthException ? " (sign-in expired)" : ""));
                if (ex is AuthException)
                {
                    try { if (await RefreshAsync(stop)) continue; } catch (Exception) { }
                    _store.Notify("Twitch sign-in expired", "Connect Twitch again in Settings to keep posting flight updates.", "warn");
                    Disconnect();
                    continue;
                }
                try { await Task.Delay(TimeSpan.FromSeconds(backoff), stop); } catch (OperationCanceledException) { return; }
                backoff = Math.Min(300, backoff * 2);
            }
            finally { _conn.Dispose(); _conn = null; }
        }
    }

    private sealed class AuthException : Exception { }

    private async Task RunConnectionAsync(CancellationToken token)
    {
        using var tcp = new TcpClient();
        await tcp.ConnectAsync("irc.chat.twitch.tv", 6697, token);
        await using var ssl = new SslStream(tcp.GetStream());
        await ssl.AuthenticateAsClientAsync("irc.chat.twitch.tv");
        using var reader = new StreamReader(ssl, Encoding.UTF8);
        await using var writer = new StreamWriter(ssl, new UTF8Encoding(false)) { NewLine = "\r\n", AutoFlush = true };
        var channel = Channel;
        await writer.WriteLineAsync($"PASS oauth:{J.Str(_auth["access"])}");
        await writer.WriteLineAsync($"NICK {Login.ToLowerInvariant()}");
        await writer.WriteLineAsync($"JOIN #{channel}");

        var readTask = reader.ReadLineAsync(token).AsTask();
        var lastPing = DateTime.UtcNow;
        Task<bool>? wakeTask = null;
        while (!token.IsCancellationRequested)
        {
            if (wakeTask is null || wakeTask.IsCompleted) wakeTask = _wake.WaitAsync(TimeSpan.FromSeconds(60), token);
            var done = await Task.WhenAny(readTask, wakeTask);
            if (done == readTask)
            {
                var line = await readTask ?? throw new IOException("closed");
                if (line.StartsWith("PING", StringComparison.Ordinal)) await writer.WriteLineAsync("PONG" + line[4..]);
                else if (line.Contains("Login authentication failed", StringComparison.OrdinalIgnoreCase) || line.Contains("Improperly formatted auth", StringComparison.OrdinalIgnoreCase)) throw new AuthException();
                else if (line.Contains($" JOIN #{channel}", StringComparison.OrdinalIgnoreCase)) { Status = "online"; _store.Broadcast(new JsonObject { ["t"] = "twitch", ["d"] = Info() }); }
                readTask = reader.ReadLineAsync(token).AsTask();
            }
            if (Channel != channel) return;     // channel changed in Settings: reconnect
            if (Status == "online")
            {
                while (true)
                {
                    string? text;
                    lock (_queue) text = _queue.Count > 0 ? _queue.Dequeue() : null;
                    if (text is null) break;
                    await writer.WriteLineAsync($"PRIVMSG #{channel} :{text.Replace('\r', ' ').Replace('\n', ' ')}");
                    LastSent = DateTime.UtcNow;
                    await Task.Delay(1200, token);     // well inside Twitch's chat rate limit
                }
            }
            if ((DateTime.UtcNow - lastPing).TotalMinutes >= 4) { lastPing = DateTime.UtcNow; await writer.WriteLineAsync("PING :tmi.twitch.tv"); }
        }
    }

    public void Dispose()
    {
        _stop.Cancel();
        _stop.Dispose();
    }
}
