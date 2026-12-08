using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace NavdeckEfb;

// ACARS through the Hoppie network (www.hoppie.nl/acars), used by VATSIM and IVAO controllers for datalink:
// telex, ATIS and weather requests, departure clearance (PDC) and CPDLC with logon, WILCO / UNABLE and so on.
//
// Each pilot uses their own free Hoppie logon code (Settings > ACARS). Messages are kept with the flight (f.acars).
// Polling follows Hoppie's rules: nothing until the pilot first uses ACARS, then every 45 to 75 seconds at random,
// every 20 seconds for a few minutes after a request, a 15 second timeout, and no retry burst after a failure.
internal sealed class HoppieClient : IDisposable
{
    private const string Url = "https://www.hoppie.nl/acars/system/connect.html";
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };
    private readonly Store _store;
    private readonly CancellationTokenSource _stop = new();
    private readonly SemaphoreSlim _wake = new(0, 1);
    private readonly Random _rnd = new();
    private DateTime _activeUntil = DateTime.MinValue;   // fast polling (after a request)
    private bool _used;                                  // the pilot has used ACARS this session
    private Task? _loop;

    public HoppieClient(Store store) => _store = store;

    public string Status { get; private set; } = "off";
    public DateTime? LastPoll { get; private set; }

    private string Logon => J.Str(_store.Settings["hoppieLogon"]).Trim();

    private string Callsign()
    {
        lock (_store.Gate)
        {
            var f = _store.Flight;
            var cs = J.Str(f["callsign"]) is { Length: > 0 } c ? c : J.Str(f["flightNo"]);
            return new string(cs.ToUpperInvariant().Where(char.IsLetterOrDigit).Take(8).ToArray());
        }
    }

    public void Start() => _loop = Task.Run(LoopAsync);

    private async Task LoopAsync()
    {
        while (!_stop.IsCancellationRequested)
        {
            var fast = DateTime.UtcNow < _activeUntil;
            var wait = fast ? TimeSpan.FromSeconds(20) : TimeSpan.FromSeconds(45 + _rnd.Next(31));
            try { await _wake.WaitAsync(wait, _stop.Token); } catch (OperationCanceledException) { return; }
            if (!_used || Logon.Length < 10 || Callsign().Length < 3) { Status = Logon.Length < 10 ? "off" : "idle"; continue; }
            try { await PollAsync(_stop.Token); }
            catch (Exception ex) when (!_stop.IsCancellationRequested) { Status = "offline"; TrackLog.Write("ACARS poll failed: " + ex.GetType().Name); }
        }
    }

    private async Task<string> CallAsync(string from, string to, string type, string packet, CancellationToken token)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["logon"] = Logon, ["from"] = from, ["to"] = to, ["type"] = type, ["packet"] = packet,
        });
        using var response = await Http.PostAsync(Url, content, token);
        return (await response.Content.ReadAsStringAsync(token)).Trim();
    }

    private async Task PollAsync(CancellationToken token)
    {
        var me = Callsign();
        var text = await CallAsync(me, "SERVER", "poll", "", token);
        LastPoll = DateTime.UtcNow;
        if (text.StartsWith("error", StringComparison.OrdinalIgnoreCase))
        {
            Status = text.Contains("logon", StringComparison.OrdinalIgnoreCase) ? "bad logon" : text.Contains("callsign already in use", StringComparison.OrdinalIgnoreCase) ? "callsign in use" : "error";
            return;
        }
        Status = "online";
        foreach (var (from, type, packet) in Parse(text)) Received(from, type, packet);
    }

    // "ok {EGLL cpdlc {/data2/2/1/NE/LOGON ACCEPTED}} {BAW telex {HELLO}}" -> (from, type, packet) per message
    public static List<(string From, string Type, string Packet)> Parse(string reply)
    {
        var list = new List<(string, string, string)>();
        if (!reply.StartsWith("ok", StringComparison.OrdinalIgnoreCase)) return list;
        var i = 2;
        while (true)
        {
            var open = reply.IndexOf('{', i);
            if (open < 0) break;
            // the matching closing brace of this message (packets contain one inner {...})
            int depth = 0, close = -1;
            for (var k = open; k < reply.Length; k++)
            {
                if (reply[k] == '{') depth++;
                else if (reply[k] == '}' && --depth == 0) { close = k; break; }
            }
            if (close < 0) break;
            var inner = reply.Substring(open + 1, close - open - 1);
            var m = Regex.Match(inner, @"^\s*(\S+)\s+(\S+)\s+\{(.*)\}\s*$", RegexOptions.Singleline);
            if (m.Success) list.Add((m.Groups[1].Value, m.Groups[2].Value.ToLowerInvariant(), m.Groups[3].Value));
            i = close + 1;
        }
        return list;
    }

    // "/data2/12/3/WU/CLEARED TO EHAM VIA ..." -> (min 12, mrn 3, ra WU, text)
    public static (int Min, int? Mrn, string Ra, string Text)? ParseCpdlc(string packet)
    {
        var m = Regex.Match(packet, @"^/data2/(\d+)/(\d*)/([A-Z]*)/(.*)$", RegexOptions.Singleline);
        if (!m.Success) return null;
        return (int.Parse(m.Groups[1].Value), m.Groups[2].Value.Length > 0 ? int.Parse(m.Groups[2].Value) : null, m.Groups[3].Value, m.Groups[4].Value.Replace("@", "").Trim());
    }

    private void Received(string from, string type, string packet)
    {
        lock (_store.Gate)
        {
            var f = _store.Flight;
            var msg = new JsonObject
            {
                ["id"] = Guid.NewGuid().ToString("N")[..10],
                ["dir"] = "up", ["from"] = from, ["type"] = type, ["time"] = J.Iso(DateTime.UtcNow),
            };
            if (type == "cpdlc" && ParseCpdlc(packet) is { } c)
            {
                msg["text"] = c.Text;
                msg["min"] = c.Min;
                if (c.Mrn is { } mrn) msg["mrn"] = mrn;
                msg["ra"] = c.Ra;
                var upper = c.Text.ToUpperInvariant();
                if (upper.Contains("LOGON ACCEPTED")) f["acarsStation"] = from;
                if (upper.Contains("LOGOFF") || upper.Contains("SERVICE TERMINATED")) f.Remove("acarsStation");
            }
            else msg["text"] = packet.Trim();
            Messages(f).Add(msg);
            _store.Touch("flight");
        }
        var title = type == "cpdlc" ? $"CPDLC from {from}" : type == "info" || from.Equals("SERVER", StringComparison.OrdinalIgnoreCase) ? "ACARS information" : $"ACARS from {from}";
        _store.Notify(title, packet.Length > 140 ? ParseCpdlc(packet)?.Text ?? packet[..140] + "…" : ParseCpdlc(packet)?.Text ?? packet, "info");
    }

    private static JsonArray Messages(JsonObject f)
    {
        if (f["acars"] is JsonArray a) return a;
        var n = new JsonArray();
        f["acars"] = n;
        return n;
    }

    private int NextMin(JsonObject f)
    {
        var n = (int)(J.Num(f["acarsMin"]) ?? 0) + 1;
        f["acarsMin"] = n;
        return n;
    }

    // Sends a message and keeps it with the flight. Returns an error, or null when Hoppie accepted it.
    // kind: telex | inforeq | cpdlc-logon | cpdlc-logoff | cpdlc-request | cpdlc-reply | pdc
    public async Task<string?> SendAsync(JsonObject req, CancellationToken token)
    {
        if (Logon.Length < 10) return "Add your Hoppie logon code in Settings > ACARS first.";
        var me = Callsign();
        if (me.Length < 3) return "Load a flight with a callsign first.";
        var kind = J.Str(req["kind"]);
        var to = J.Str(req["to"]).ToUpperInvariant().Trim();
        var text = J.Str(req["text"]).Trim();
        string type, packet, shown;
        JsonObject? replyTo = null;
        lock (_store.Gate)
        {
            var f = _store.Flight;
            switch (kind)
            {
                case "telex":
                    if (to.Length < 2 || text.Length == 0) return "Enter who to send to and the message.";
                    (type, packet, shown) = ("telex", text.ToUpperInvariant(), text.ToUpperInvariant());
                    break;
                case "inforeq":
                    // text: "vatatis EGLL", "metar EGLL" or "taf EGLL"
                    if (!Regex.IsMatch(text, @"^(metar|taf|shorttaf|vatatis|ivaoatis|peatis) [A-Z0-9]{3,4}$", RegexOptions.IgnoreCase)) return "Unknown information request.";
                    (type, packet, shown, to) = ("inforeq", text.ToLowerInvariant().Split(' ')[0] + " " + text.Split(' ')[1].ToUpperInvariant(), "REQUEST " + text.ToUpperInvariant(), "SERVER");
                    break;
                case "pdc":
                    // departure clearance by telex, in the format VATSIM controllers' clients expect
                    if (to.Length < 3) return "Enter the station that gives clearance (usually the departure airport).";
                    (type, packet) = ("telex", $"REQUEST PREDEP CLEARANCE {me} {J.Str(f["type"]).ToUpperInvariant()} TO {J.Str(f["arr"]).ToUpperInvariant()} AT {J.Str(f["dep"]).ToUpperInvariant()} STAND {J.Str(req["stand"]).ToUpperInvariant().Trim()} ATIS {J.Str(req["atis"]).ToUpperInvariant().Trim()}".Replace("  ", " "));
                    shown = packet;
                    break;
                case "cpdlc-logon":
                    if (to.Length < 3) return "Enter the ATC station to log on to (for example EGTT).";
                    (type, packet, shown) = ("cpdlc", $"/data2/{NextMin(f)}//Y/REQUEST LOGON", "REQUEST LOGON");
                    break;
                case "cpdlc-logoff":
                    to = J.Str(f["acarsStation"]);
                    if (to.Length == 0) return "Not logged on to a CPDLC station.";
                    (type, packet, shown) = ("cpdlc", $"/data2/{NextMin(f)}//N/LOGOFF", "LOGOFF");
                    f.Remove("acarsStation");
                    break;
                case "cpdlc-request":
                    to = J.Str(f["acarsStation"]);
                    if (to.Length == 0) return "Log on to a CPDLC station first.";
                    if (text.Length == 0) return "Enter the request.";
                    (type, packet, shown) = ("cpdlc", $"/data2/{NextMin(f)}//Y/{text.ToUpperInvariant()}", text.ToUpperInvariant());
                    break;
                case "cpdlc-reply":
                    replyTo = Messages(f).OfType<JsonObject>().FirstOrDefault(m => J.Str(m["id"]) == J.Str(req["replyTo"]));
                    if (replyTo is null || J.Num(replyTo["min"]) is not { } min) return "That message cannot be answered.";
                    var answer = text.ToUpperInvariant();
                    if (answer is not ("WILCO" or "UNABLE" or "STANDBY" or "ROGER" or "AFFIRM" or "NEGATIVE")) return "Unknown answer.";
                    to = J.Str(replyTo["from"]);
                    (type, packet, shown) = ("cpdlc", $"/data2/{NextMin(f)}/{(int)min}/N/{answer}", answer);
                    break;
                default:
                    return "Unknown ACARS message.";
            }
        }

        string reply;
        try { reply = await CallAsync(me, to, type, packet, token); }
        catch (Exception) when (!token.IsCancellationRequested) { return "The Hoppie ACARS network is not reachable right now."; }
        if (!reply.StartsWith("ok", StringComparison.OrdinalIgnoreCase))
            return reply.Contains("logon", StringComparison.OrdinalIgnoreCase) ? "Hoppie did not accept your logon code. Check it in Settings > ACARS." : "Hoppie did not accept the message: " + reply;

        _used = true;
        _activeUntil = DateTime.UtcNow.AddMinutes(4);
        lock (_store.Gate)
        {
            var f = _store.Flight;
            Messages(f).Add(new JsonObject
            {
                ["id"] = Guid.NewGuid().ToString("N")[..10],
                ["dir"] = "down", ["to"] = to, ["type"] = type, ["text"] = shown, ["time"] = J.Iso(DateTime.UtcNow),
            });
            if (replyTo is not null) replyTo["answered"] = shown;
            _store.Touch("flight");
        }
        // an information request is answered straight away in the reply
        foreach (var (from, t, p) in Parse(reply)) Received(from, t, p);
        if (_wake.CurrentCount == 0) _wake.Release();
        return null;
    }

    public void Dispose()
    {
        _stop.Cancel();
        try { _loop?.Wait(2000); } catch (Exception) { /* closing */ }
    }
}
