using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text.Json.Nodes;

namespace NavdeckEfb;

// Posts each signed journey log (PDF) to the NAVDECK Discord channel through a webhook, and uploads a copy to the
// NAVDECK Google Drive through a small Google Apps Script web app that saves it in the owner's Drive (no server).
// Reports wait in an outbox folder until Discord accepts them, so nothing is lost when offline.
// The webhook link is added at build time from a GitHub secret; it is never in the source code.
internal sealed class ReportOutbox : IDisposable
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(60) };

    private readonly Store _store;
    private readonly string _dir, _failedDir;
    private readonly string? _webhook, _safetyWebhook, _faultsWebhook, _driveUrl, _liveWebhook;
    private readonly CancellationTokenSource _cts = new();
    private readonly SemaphoreSlim _wake = new(0);
    private readonly SemaphoreSlim _sending = new(1, 1);
    private Task? _loop;

    public Func<string, Task<byte[]>>? PdfRenderer { get; set; }

    public ReportOutbox(Store store, string? webhookUrl = null, bool useBuiltIn = true, string? safetyWebhookUrl = null, string? faultsWebhookUrl = null,
        string? driveUrl = null, string? liveWebhookUrl = null)
    {
        _store = store;
        // Google Drive upload: the private link of the Apps Script web app (GitHub secret EFB_GDRIVE_URL), kept secret like a webhook.
        _driveUrl = Valid(driveUrl) ? driveUrl : useBuiltIn && Valid(BuiltInWebhook("DriveUploadUrl")) ? BuiltInWebhook("DriveUploadUrl") : null;
        // Live flight updates (pushback, airborne, landed, on blocks): only to their own channel (EFB_DISCORD_LIVE_WEBHOOK).
        _liveWebhook = Valid(liveWebhookUrl) ? liveWebhookUrl : useBuiltIn && Valid(BuiltInWebhook("DiscordLiveWebhook")) ? BuiltInWebhook("DiscordLiveWebhook") : null;
        _webhook = Valid(webhookUrl) ? webhookUrl : useBuiltIn && Valid(BuiltInWebhook()) ? BuiltInWebhook() : null;
        // Safety reports go to their own channel when a second webhook is set, otherwise with the journey logs.
        _safetyWebhook = Valid(safetyWebhookUrl) ? safetyWebhookUrl
            : useBuiltIn && Valid(BuiltInWebhook("DiscordSafetyWebhook")) ? BuiltInWebhook("DiscordSafetyWebhook") : _webhook;
        // Aircraft faults go to their own channel when a third webhook is set, otherwise with the safety reports.
        _faultsWebhook = Valid(faultsWebhookUrl) ? faultsWebhookUrl
            : useBuiltIn && Valid(BuiltInWebhook("DiscordFaultsWebhook")) ? BuiltInWebhook("DiscordFaultsWebhook") : _safetyWebhook;
        _dir = Path.Combine(store.DataDir, "outbox");
        _failedDir = Path.Combine(_dir, "not-sent");
        Directory.CreateDirectory(_dir);
    }

    public bool Available => _webhook is not null;
    public bool SafetyAvailable => _safetyWebhook is not null;
    public bool SafetySeparate => _safetyWebhook is not null && _safetyWebhook != _webhook;
    public bool FaultsAvailable => _faultsWebhook is not null;
    public bool FaultsSeparate => _faultsWebhook is not null && _faultsWebhook != _safetyWebhook && _faultsWebhook != _webhook;
    public bool DriveAvailable => _driveUrl is not null;
    public bool LiveAvailable => _liveWebhook is not null;

    // A live flight update: "pushback", "takeoff", "landing", "gatein" or an IFE "order", with a snapshot of the flight.
    // Not worth posting once it is old (the PC was offline), so it is dropped after 30 minutes.
    public bool EnqueueLive(string ev, JsonObject info)
    {
        if (!LiveAvailable) return false;
        var item = new JsonObject
        {
            ["kind"] = "live",
            ["event"] = ev,
            ["info"] = info.DeepClone(),
            ["queued"] = J.Iso(DateTime.UtcNow),
            ["tries"] = 0,
            ["nextTry"] = J.Iso(DateTime.UtcNow),
        };
        File.WriteAllText(Path.Combine(_dir, $"live-{DateTime.UtcNow:yyyyMMddHHmmssfff}-{ev}.json"), item.ToJsonString());
        _wake.Release();
        return true;
    }
    public int Pending => Directory.EnumerateFiles(_dir, "*.json").Count();

    private static bool Valid(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) && (u.Scheme == Uri.UriSchemeHttps || u.IsLoopback);

    private static string? BuiltInWebhook(string key = "DiscordWebhook") =>
        typeof(ReportOutbox).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(a => a.Key == key)?.Value?.Trim();

    public void Start() => _loop = Task.Run(LoopAsync);

    // Called when a flight is signed and closed.
    public bool Enqueue(JsonObject flight)
    {
        if (!Available) return false;
        var id = new string(J.Str(flight["id"]).Where(char.IsLetterOrDigit).Take(40).ToArray());
        if (id.Length == 0) return false;
        var closed = flight["closed"] as JsonObject;
        var times = flight["times"] as JsonObject;
        var fuel = flight["fuel"] as JsonObject;
        var landing = flight["landing"] as JsonObject;
        var flightNo = J.Str(flight["flightNo"]) is { Length: > 0 } n ? n : J.Str(flight["callsign"]);
        var arrival = flight["diversion"] is JsonObject d ? J.Str(d["to"]) : J.Str(flight["arr"]);
        string? block = J.Time(times?["out"]) is { } o && J.Time(times?["in"]) is { } i ? $"{(int)(i - o).TotalHours}:{(i - o).Minutes:00}" : null;
        double? burn = J.Num(fuel?["out"]) is { } a && J.Num(fuel?["in"]) is { } b ? a - b : null;
        var airlineCode = J.Str(flight["airline"]).Trim().ToUpperInvariant();
        var item = new JsonObject
        {
            ["id"] = id,
            ["airline"] = string.Join(" ", new[] { J.Str(flight["airlineName"]), airlineCode.Length > 0 ? $"({airlineCode})" : "" }.Where(x => x.Length > 0)),
            ["logo"] = AirlineLogo(airlineCode),
            // no logo of the pilot's own: Discord shows the airline's logo from a public logo service by IATA code
            ["logoUrl"] = J.Bool(_store.Settings["autoLogos"], true) && J.Str(flight["airlineIata"]) is { Length: 2 } iata && iata.All(char.IsLetterOrDigit)
                ? $"https://pics.avs.io/240/96/{iata.ToUpperInvariant()}@2x.png" : null,
            ["flight"] = flightNo,
            ["route"] = $"{J.Str(flight["dep"])}-{arrival}",
            ["aircraft"] = string.Join(" ", new[] { J.Str(flight["type"]), J.Str(flight["reg"]) }.Where(x => x.Length > 0)),
            ["pic"] = J.Str(closed?["name"]),
            ["closedAt"] = J.Str(closed?["time"]),
            ["block"] = block,
            ["burnKg"] = burn,
            ["rate"] = J.Num(landing?["rate"]),
            ["diverted"] = flight["diversion"] is JsonObject,
            ["goArounds"] = (flight["goArounds"] as JsonArray)?.Count ?? 0,
            ["tries"] = 0,
            ["nextTry"] = J.Iso(DateTime.UtcNow),
        };
        File.WriteAllText(Path.Combine(_dir, id + ".json"), item.ToJsonString());
        _wake.Release();
        return true;
    }

    // Called when a flight is signed and closed: queue the upload of its journey log PDF to Google Drive.
    // Saved as NAVDECK Journey logs / <pilot> / <year> / 2026-11-30 BAW428 EGLL-EHAM.pdf
    public bool EnqueueDrive(JsonObject flight)
    {
        if (!DriveAvailable) return false;
        var id = new string(J.Str(flight["id"]).Where(char.IsLetterOrDigit).Take(40).ToArray());
        if (id.Length == 0) return false;
        var t = flight["times"] as JsonObject;
        var when = J.Time(t?["out"]) ?? J.Time(flight["created"]) ?? DateTime.UtcNow;
        var flightNo = J.Str(flight["flightNo"]) is { Length: > 0 } n ? n : J.Str(flight["callsign"]);
        var arrival = flight["diversion"] is JsonObject d ? J.Str(d["to"]) : J.Str(flight["arr"]);
        var pic = J.Str((flight["closed"] as JsonObject)?["name"]) is { Length: > 0 } p ? p : J.Str(_store.Settings["picName"]);
        var item = new JsonObject
        {
            ["kind"] = "drive",
            ["folder"] = "flight",
            ["id"] = id,
            ["flight"] = flightNo,
            ["route"] = $"{J.Str(flight["dep"])}-{arrival}",
            ["path"] = $"{(pic.Length > 0 ? pic : "Unknown pilot")}/{when:yyyy}/{when:yyyy-MM-dd} {(flightNo.Length > 0 ? flightNo : "Flight")} {J.Str(flight["dep"])}-{arrival}.pdf",
            ["description"] = $"NAVDECK EFB journey log. {flightNo} {J.Str(flight["dep"])}-{arrival}, {J.Str(flight["type"])} {J.Str(flight["reg"])}, PIC {pic}.".Trim(),
            ["tries"] = 0,
            ["nextTry"] = J.Iso(DateTime.UtcNow),
        };
        File.WriteAllText(Path.Combine(_dir, id + "-drive.json"), item.ToJsonString());
        _wake.Release();
        return true;
    }

    // Leaderboard: a short summary of each closed flight goes to the NAVDECK Google script, which keeps the
    // community leaderboard in a Google Sheet. The script ignores a flight it already has.
    public bool EnqueueStats(JsonObject summary)
    {
        if (!DriveAvailable) return false;
        if (J.Bool(summary["imported"], false)) return false;     // flights imported from another logbook are not on the leaderboard
        var id = new string(J.Str(summary["id"]).Where(char.IsLetterOrDigit).Take(40).ToArray());
        if (id.Length == 0) return false;
        var pilot = J.Str(summary["pic"]) is { Length: > 0 } p ? p : J.Str(_store.Settings["picName"]);
        if (pilot.Length == 0) return false;
        var row = new JsonObject
        {
            ["id"] = id,
            ["pilot"] = pilot,
            ["date"] = J.Str(summary["date"]),
            ["flightNo"] = J.Str(summary["flightNo"]),
            ["dep"] = J.Str(summary["dep"]),
            ["arr"] = J.Str(summary["arr"]),
            ["type"] = J.Str(summary["type"]),
            ["blockMin"] = J.Num(summary["blockMs"]) is { } b ? Math.Round(b / 60000) : null,
            ["airMin"] = J.Num(summary["airMs"]) is { } a ? Math.Round(a / 60000) : null,
            ["rate"] = J.Num(summary["rate"]) is { } r ? Math.Round(r) : null,
            ["distanceNm"] = J.Num(summary["distanceNm"]) is { } d ? Math.Round(d) : null,
            ["fuelDiffKg"] = J.Num(summary["arrFuelDiffKg"]) is { } fd ? Math.Round(fd) : null,
            ["goArounds"] = J.Num(summary["goArounds"]) ?? 0,
            ["diverted"] = J.Bool(summary["diverted"], false),
            ["paxStars"] = J.Num(summary["paxStars"]),
            ["profit"] = J.Num(summary["profit"]) is { } pr ? Math.Round(pr) : null,
            ["currency"] = J.Str(summary["currency"]),
            ["arrDelayMin"] = J.Num(summary["arrDelayMin"]) is { } ad ? Math.Round(ad) : null,
            ["approachScore"] = J.Num(summary["approachScore"]),
        };
        File.WriteAllText(Path.Combine(_dir, "stats" + id + ".json"), new JsonObject
        {
            ["kind"] = "stats", ["row"] = row, ["tries"] = 0, ["nextTry"] = J.Iso(DateTime.UtcNow),
        }.ToJsonString());
        _wake.Release();
        return true;
    }

    // Past flights the leaderboard has not had yet (first start of V2, or flights closed while it was not set up).
    public int BackfillStats()
    {
        if (!DriveAvailable) return 0;
        var sentFile = Path.Combine(_dir, "..", "leaderboard-sent.txt");
        var sent = File.Exists(sentFile) ? new HashSet<string>(File.ReadAllLines(sentFile)) : new HashSet<string>();
        JsonObject[] list;
        lock (_store.Gate) list = _store.History.OfType<JsonObject>().Select(x => (JsonObject)x.DeepClone()).ToArray();
        var n = 0;
        foreach (var item in list.Take(500))
        {
            var id = J.Str(item["id"]);
            if (id.Length == 0 || sent.Contains(id)) continue;
            if (EnqueueStats(item)) n++;
        }
        return n;
    }

    private void MarkStatsSent(string id)
    {
        try { File.AppendAllText(Path.Combine(_dir, "..", "leaderboard-sent.txt"), id + Environment.NewLine); } catch (Exception) { /* sent again next time; the script ignores repeats */ }
    }

    // The community leaderboard from the Google script (cached for 5 minutes).
    private (DateTime At, string Json)? _board;
    public async Task<string?> LeaderboardAsync(CancellationToken token)
    {
        if (!DriveAvailable) return null;
        if (_board is { } c && DateTime.UtcNow - c.At < TimeSpan.FromMinutes(5)) return c.Json;
        var sep = _driveUrl!.Contains('?') ? "&" : "?";
        using var response = await Http.GetAsync(_driveUrl + sep + "board=1", token);
        var text = await response.Content.ReadAsStringAsync(token);
        if (!response.IsSuccessStatusCode || !text.TrimStart().StartsWith('{')) return null;
        _board = (DateTime.UtcNow, text);
        return text;
    }

    // Built-in AI debrief: the flight's numbers go to the NAVDECK Google script, which asks the AI service with the key
    // kept in the script's own settings (Script properties). The key is never in the app or in GitHub. check=true only
    // asks whether the script has a key. Returns the script's JSON answer, or null when it did not answer with JSON.
    public async Task<string?> AiDebriefAsync(string facts, string prompt, string pilot, bool check, CancellationToken token)
    {
        if (!DriveAvailable) return null;
        var body = new JsonObject
        {
            ["app"] = "NAVDECK EFB", ["kind"] = "ai", ["check"] = check,
            ["facts"] = facts.Length > 12000 ? facts[..12000] : facts,
            ["prompt"] = prompt.Length > 6000 ? prompt[..6000] : prompt,
            ["pilot"] = pilot.Length > 64 ? pilot[..64] : pilot,
        };
        using var content = new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json");
        using var response = await Http.PostAsync(_driveUrl, content, token);   // Google redirects to the answer; followed automatically
        var text = await response.Content.ReadAsStringAsync(token);
        return text.TrimStart().StartsWith('{') ? text : null;
    }

    // Called when a safety report is closed: queue its PDF for the safety reports folder on Google Drive.
    // Saved as <safety reports folder> / <year> / SR-2026-0001 Bird strike BAW428 EGKK-EGLL.pdf
    public bool EnqueueSafetyDrive(JsonObject report)
    {
        if (!DriveAvailable) return false;
        var id = new string(J.Str(report["id"]).Where(char.IsLetterOrDigit).Take(40).ToArray());
        if (id.Length == 0) return false;
        var fl = report["flight"] as JsonObject;
        var when = J.Time(report["openedAt"]) ?? DateTime.UtcNow;
        var flightNo = J.Str(fl?["flightNo"]);
        var sector = J.Str(fl?["dep"]).Length > 0 ? $"{J.Str(fl?["dep"])}-{J.Str(fl?["arr"])}" : "";
        var name = string.Join(" ", new[] { J.Str(report["number"]), J.Str(report["typeName"]), flightNo, sector }.Where(x => x.Length > 0));
        var item = new JsonObject
        {
            ["kind"] = "drive",
            ["folder"] = "safety",
            ["id"] = "safety:" + id,
            ["flight"] = J.Str(report["number"]),
            ["route"] = J.Str(report["typeName"]),
            ["path"] = $"{when:yyyy}/{(name.Length > 0 ? name : "Safety report")}.pdf",
            ["description"] = $"NAVDECK EFB safety report {J.Str(report["number"])}: {J.Str(report["typeName"])}, severity {J.Str(report["severity"])}. {flightNo} {sector}".Trim(),
            ["tries"] = 0,
            ["nextTry"] = J.Iso(DateTime.UtcNow),
        };
        File.WriteAllText(Path.Combine(_dir, "safety" + id + "-drive.json"), item.ToJsonString());
        _wake.Release();
        return true;
    }

    // Called when a safety report is closed. Safety reports are posted as a Discord message (no PDF).
    public bool EnqueueSafety(JsonObject report)
    {
        if (!SafetyAvailable) return false;
        var id = new string(J.Str(report["id"]).Where(char.IsLetterOrDigit).Take(40).ToArray());
        if (id.Length == 0) return false;
        var item = new JsonObject
        {
            ["kind"] = "safety",
            ["id"] = "sr" + id,
            ["reportId"] = id,
            ["flight"] = J.Str(report["number"]),
            ["route"] = J.Str(report["typeName"]),
            ["report"] = report.DeepClone(),
            ["tries"] = 0,
            ["nextTry"] = J.Iso(DateTime.UtcNow),
        };
        ((JsonObject)item["report"]!)["closed"]?.AsObject().Remove("signature");   // keep the outbox small
        File.WriteAllText(Path.Combine(_dir, "sr" + id + ".json"), item.ToJsonString());
        _wake.Release();
        return true;
    }

    // Called for each aircraft fault (automatic or reported by the pilot). Posted as a Discord message.
    public bool EnqueueFault(JsonObject fault)
    {
        if (!FaultsAvailable) return false;
        var id = new string(J.Str(fault["id"]).Where(char.IsLetterOrDigit).Take(40).ToArray());
        if (id.Length == 0) return false;
        var item = new JsonObject
        {
            ["kind"] = "fault",
            ["id"] = "ft" + id,
            ["faultId"] = id,
            ["flight"] = J.Str(fault["flightNo"]),
            ["route"] = J.Str(fault["label"]),
            ["fault"] = fault.DeepClone(),
            ["tries"] = 0,
            ["nextTry"] = J.Iso(DateTime.UtcNow),
        };
        File.WriteAllText(Path.Combine(_dir, "ft" + id + ".json"), item.ToJsonString());
        _wake.Release();
        return true;
    }

    private async Task LoopAsync()
    {
        var token = _cts.Token;
        while (!token.IsCancellationRequested)
        {
            try
            {
                await SendDueAsync(token);
            }
            catch (Exception) when (!token.IsCancellationRequested)
            {
                // Try again on the next pass.
            }
            try
            {
                await _wake.WaitAsync(TimeSpan.FromSeconds(60), token);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    // Sends every report whose retry time has come. Returns how many were sent.
    public async Task<int> SendDueAsync(CancellationToken token = default, bool ignoreSchedule = false)
    {
        if ((!Available && !SafetyAvailable && !FaultsAvailable && !DriveAvailable && !LiveAvailable) || PdfRenderer is null) return 0;
        var discordOn = J.Bool(_store.Settings["sendReports"], true);
        var driveOn = J.Bool(_store.Settings["driveUpload"], true);
        var liveOn = J.Bool(_store.Settings["liveUpdates"], true);
        if (!discordOn && !driveOn && !liveOn) return 0;
        await _sending.WaitAsync(token);
        var sent = 0;
        try
        {
            foreach (var file in Directory.EnumerateFiles(_dir, "*.json").ToList())
            {
                if (JsonNode.Parse(await File.ReadAllTextAsync(file, token)) is not JsonObject item) continue;
                if (!ignoreSchedule && J.Time(item["nextTry"]) is { } next && next > DateTime.UtcNow) continue;

                var safety = J.Str(item["kind"]) == "safety";
                var fault = J.Str(item["kind"]) == "fault";
                var drive = J.Str(item["kind"]) == "drive";
                var live = J.Str(item["kind"]) == "live";
                var stats = J.Str(item["kind"]) == "stats";
                if (live && (!liveOn || (J.Time(item["queued"]) is { } q && DateTime.UtcNow - q > TimeSpan.FromMinutes(30)))) { File.Delete(file); continue; }
                if (stats && !J.Bool(_store.Settings["leaderboard"], true)) { File.Delete(file); continue; }
                if (!live && !stats && (drive ? !driveOn : !discordOn)) continue;    // switched off in Settings: keep it until switched on again
                var (result, waitSeconds) = stats ? await TrySendStatsAsync(item, token) : live ? await TrySendLiveAsync(item, token) : drive ? await TrySendDriveAsync(item, token) : fault ? await TrySendFaultAsync(item, token) : safety ? await TrySendSafetyAsync(item, token) : await TrySendAsync(item, token);
                if (result == Outcome.Sent)
                {
                    File.Delete(file);
                    sent++;
                    if (live) { }
                    else if (stats) MarkStatsSent(J.Str(item["row"]?["id"]));
                    else if (drive) _store.Notify(J.Str(item["folder"]) == "safety" ? "Safety report saved to Google Drive" : "Journey log saved to Google Drive",
                        $"{J.Str(item["flight"])} {J.Str(item["route"])} is in the {(J.Str(item["folder"]) == "safety" ? "safety reports" : "flight reports")} folder.", "good");
                    else if (fault) _store.MarkFault(J.Str(item["faultId"]), J.Iso(DateTime.UtcNow));
                    else if (safety)
                    {
                        _store.MarkSafety(J.Str(item["reportId"]), "discord", J.Iso(DateTime.UtcNow));
                        _store.Notify("Safety report posted", $"{J.Str(item["flight"])} {J.Str(item["route"])} was sent to the NAVDECK Discord.", "good");
                    }
                    else _store.Notify("Journey log posted", $"{J.Str(item["flight"])} {J.Str(item["route"])} was sent to the NAVDECK Discord.", "good");
                }
                else if (result == Outcome.Rejected)
                {
                    Directory.CreateDirectory(_failedDir);
                    File.Move(file, Path.Combine(_failedDir, Path.GetFileName(file)), overwrite: true);
                    if (live || stats) continue;     // nothing for the pilot to do about these
                    if (fault) { _store.MarkFault(J.Str(item["faultId"]), "failed"); continue; }
                    if (drive) { _store.Notify("Journey log not saved to Google Drive", $"The NAVDECK Drive did not accept {J.Str(item["flight"])}. Export the PDF from the Journey log page instead.", "bad"); continue; }
                    if (safety) _store.MarkSafety(J.Str(item["reportId"]), "discord", "failed");
                    _store.Notify("Journey log not sent", $"Discord did not accept the report for {J.Str(item["flight"])}. Export the PDF from the Report tab instead.", "bad");
                }
                else
                {
                    var tries = (int)(J.Num(item["tries"]) ?? 0) + 1;
                    var delay = waitSeconds ?? Math.Min(3600, 60 * Math.Pow(2, Math.Min(tries, 6)));
                    item["tries"] = tries;
                    item["nextTry"] = J.Iso(DateTime.UtcNow.AddSeconds(delay));
                    await File.WriteAllTextAsync(file, item.ToJsonString(), token);
                }
            }
        }
        finally
        {
            _sending.Release();
        }
        return sent;
    }

    private enum Outcome { Sent, RetryLater, Rejected }

    private static string Field(JsonObject item, string key) => J.Str(item[key]) is { Length: > 0 } v ? v : "-";

    private async Task<(Outcome, double?)> TrySendAsync(JsonObject item, CancellationToken token)
    {
        byte[] pdf;
        try
        {
            pdf = await PdfRenderer!(J.Str(item["id"]));
        }
        catch (Exception)
        {
            return (Outcome.RetryLater, null);
        }

        var title = $"Journey log {Field(item, "flight")} {Field(item, "route")}";
        var fields = new JsonArray
        {
            EmbedField("Airline", Field(item, "airline")),
            EmbedField("Flight", Field(item, "flight")),
            EmbedField("Route", Field(item, "route") + (J.Bool(item["diverted"], false) ? " (diverted)" : "")),
            EmbedField("Aircraft", Field(item, "aircraft")),
            EmbedField("Pilot in command", Field(item, "pic")),
            EmbedField("Block time", Field(item, "block")),
            EmbedField("Landing rate", J.Num(item["rate"]) is { } r ? $"{r:0} fpm" : "-"),
            EmbedField("Fuel burned", J.Num(item["burnKg"]) is { } kg ? $"{kg:N0} kg" : "-"),
            EmbedField("Go-arounds / touch-and-goes", ((int)(J.Num(item["goArounds"]) ?? 0)).ToString()),
        };
        var payload = new JsonObject
        {
            ["username"] = "NAVDECK EFB",
            ["content"] = $"**{title}**",
            ["allowed_mentions"] = new JsonObject { ["parse"] = new JsonArray() },   // never ping anyone
            ["embeds"] = new JsonArray(new JsonObject
            {
                ["title"] = title,
                ["color"] = 0xA78BFA,
                ["fields"] = fields,
                ["footer"] = new JsonObject { ["text"] = $"NAVDECK EFB {EfbServer.Version} | Signed {Field(item, "closedAt")}" },
            }),
            ["attachments"] = new JsonArray(new JsonObject { ["id"] = 0, ["filename"] = FileName(item) }),
        };
        var logo = LogoBytes(J.Str(item["logo"]));
        if (logo is not null)
        {
            ((JsonArray)payload["attachments"]!).Add(new JsonObject { ["id"] = 1, ["filename"] = "airline-logo.png" });
            ((JsonObject)((JsonArray)payload["embeds"]!)[0]!)["thumbnail"] = new JsonObject { ["url"] = "attachment://airline-logo.png" };
        }
        else if (J.Str(item["logoUrl"]) is { Length: > 0 } logoUrl)
            ((JsonObject)((JsonArray)payload["embeds"]!)[0]!)["thumbnail"] = new JsonObject { ["url"] = logoUrl };

        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(payload.ToJsonString(), System.Text.Encoding.UTF8, "application/json"), "payload_json");
        var file = new ByteArrayContent(pdf);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
        form.Add(file, "files[0]", FileName(item));
        if (logo is not null)
        {
            var image = new ByteArrayContent(logo);
            image.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            form.Add(image, "files[1]", "airline-logo.png");
        }

        try
        {
            var url = _webhook + (_webhook!.Contains('?') ? "&" : "?") + "wait=true";
            using var response = await Http.PostAsync(url, form, token);
            if (response.IsSuccessStatusCode) return (Outcome.Sent, null);
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
                return (Outcome.RetryLater, response.Headers.RetryAfter?.Delta?.TotalSeconds is { } s ? Math.Max(5, s) : 60);
            return response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge
                ? (Outcome.Rejected, null)
                : (Outcome.RetryLater, null);      // Discord busy, or the webhook was changed (fixed by an app update)
        }
        catch (Exception) when (!token.IsCancellationRequested)
        {
            return (Outcome.RetryLater, null);     // offline
        }
    }

    // Uploads the journey log PDF to the Google Apps Script web app, which saves it in the NAVDECK Drive folder.
    // The script answers {"ok": true, "url": ...}; anything that is not from the EFB, or a broken script, answers ok: false.
    private async Task<(Outcome, double?)> TrySendDriveAsync(JsonObject item, CancellationToken token)
    {
        byte[] pdf;
        try { pdf = await PdfRenderer!(J.Str(item["id"])); }
        catch (Exception) { return (Outcome.RetryLater, null); }
        var body = new JsonObject
        {
            ["app"] = "NAVDECK EFB",
            ["folder"] = J.Str(item["folder"]) is { Length: > 0 } folder ? folder : "flight",
            ["path"] = J.Str(item["path"]),
            ["description"] = J.Str(item["description"]),
            ["pdf"] = Convert.ToBase64String(pdf),
        };
        try
        {
            using var content = new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json");
            using var response = await Http.PostAsync(_driveUrl, content, token);   // Google redirects to the answer; followed automatically
            var text = await response.Content.ReadAsStringAsync(token);
            if (!response.IsSuccessStatusCode) return (Outcome.RetryLater, null);
            JsonObject? answer = null;
            try { answer = JsonNode.Parse(text) as JsonObject; } catch (Exception) { /* an HTML error page from Google */ }
            if (answer is null) return (Outcome.RetryLater, null);
            if (J.Bool(answer["ok"], false)) return (Outcome.Sent, null);
            return J.Str(answer["error"]) == "not allowed" ? (Outcome.Rejected, null) : (Outcome.RetryLater, null);
        }
        catch (Exception) when (!token.IsCancellationRequested)
        {
            return (Outcome.RetryLater, null);     // offline
        }
    }

    // The logo of the pilot's airline profile for this airline (Settings > Airline profiles), if there is one.
    private string? AirlineLogo(string code)
    {
        if (code.Length == 0 || _store.Settings["profiles"] is not JsonArray profiles) return null;
        foreach (var p in profiles.OfType<JsonObject>())
        {
            var logo = J.Str(p["logo"]);
            if (string.Equals(J.Str(p["icao"]).Trim(), code, StringComparison.OrdinalIgnoreCase) && logo.StartsWith("data:image/png;base64,") && logo.Length < 1_500_000)
                return logo;
        }
        return null;
    }

    private static byte[]? LogoBytes(string dataUrl)
    {
        const string prefix = "data:image/png;base64,";
        if (!dataUrl.StartsWith(prefix)) return null;
        try { return Convert.FromBase64String(dataUrl[prefix.Length..]); }
        catch (FormatException) { return null; }
    }

    private async Task<(Outcome, double?)> TrySendSafetyAsync(JsonObject item, CancellationToken token)
    {
        if (item["report"] is not JsonObject r) return (Outcome.Rejected, null);
        var flight = r["flight"] as JsonObject;
        var closed = r["closed"] as JsonObject;
        string S(JsonNode? n) => J.Str(n) is { Length: > 0 } v ? v : "-";
        var severity = J.Str(r["severity"]);
        var color = severity switch { "High" => 0xEF4444, "Medium" => 0xF59E0B, _ => 0x22C55E };
        var fields = new JsonArray
        {
            EmbedField("Report", S(r["number"])),
            EmbedField("Type", S(r["typeName"])),
            EmbedField("Severity", S(r["severity"])),
            EmbedField("Flight", S(flight?["flightNo"])),
            EmbedField("Route", $"{S(flight?["dep"])}-{S(flight?["arr"])}"),
            EmbedField("Aircraft", string.Join(" ", new[] { J.Str(flight?["type"]), J.Str(flight?["reg"]) }.Where(x => x.Length > 0)) is { Length: > 0 } ac ? ac : "-"),
            EmbedField("Reported by", S(r["openedBy"])),
            EmbedField("Opened", S(r["openedAt"]).Replace('T', ' ').Split('.')[0] + "z"),
            EmbedField("Closed", S(closed?["time"]).Replace('T', ' ').Split('.')[0] + "z"),
        };
        if (r["fields"] is JsonObject details)
            foreach (var (key, value) in details)
            {
                if (fields.Count >= 22) break;
                var text = J.Str(value);
                if (text.Length == 0) continue;
                fields.Add(EmbedField(J.Str(r["labels"]?[key]) is { Length: > 0 } l ? l : key, text));
            }
        fields.Add(new JsonObject { ["name"] = "Outcome", ["value"] = Clip(S(closed?["outcome"]), 1000), ["inline"] = false });
        if (J.Str(closed?["actions"]).Length > 0)
            fields.Add(new JsonObject { ["name"] = "Actions taken", ["value"] = Clip(J.Str(closed?["actions"]), 1000), ["inline"] = false });
        fields.Add(new JsonObject { ["name"] = "Closed by", ["value"] = S(closed?["name"]), ["inline"] = true });

        var title = $"Safety report {S(r["number"])}: {S(r["typeName"])}";
        var payload = new JsonObject
        {
            // no "username": the safety webhook's own name and picture are shown in Discord
            ["content"] = $"**{title}**",
            ["allowed_mentions"] = new JsonObject { ["parse"] = new JsonArray() },
            ["embeds"] = new JsonArray(new JsonObject
            {
                ["title"] = Clip(J.Str(r["title"]) is { Length: > 0 } t ? $"{title} - {t}" : title, 250),
                ["description"] = Clip(J.Str(r["narrative"]), 3500),
                ["color"] = color,
                ["fields"] = fields,
                ["footer"] = new JsonObject { ["text"] = $"NAVDECK EFB {EfbServer.Version} | Safety report closed" },
            }),
        };
        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(payload.ToJsonString(), System.Text.Encoding.UTF8, "application/json"), "payload_json");
        try
        {
            var url = _safetyWebhook + (_safetyWebhook!.Contains('?') ? "&" : "?") + "wait=true";
            using var response = await Http.PostAsync(url, form, token);
            if (response.IsSuccessStatusCode) return (Outcome.Sent, null);
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
                return (Outcome.RetryLater, response.Headers.RetryAfter?.Delta?.TotalSeconds is { } s ? Math.Max(5, s) : 60);
            return response.StatusCode is HttpStatusCode.BadRequest ? (Outcome.Rejected, null) : (Outcome.RetryLater, null);
        }
        catch (Exception) when (!token.IsCancellationRequested)
        {
            return (Outcome.RetryLater, null);
        }
    }

    private async Task<(Outcome, double?)> TrySendFaultAsync(JsonObject item, CancellationToken token)
    {
        if (item["fault"] is not JsonObject x) return (Outcome.Rejected, null);
        string S(JsonNode? n) => J.Str(n) is { Length: > 0 } v ? v : "-";
        var level = J.Str(x["level"]);
        var pilot = J.Str(x["source"]) == "pilot";
        var color = level switch { "warning" => 0xEF4444, "caution" => 0xF59E0B, _ => 0x60A5FA };
        var label = J.Str(x["label"]);
        var message = J.Str(x["message"]);
        var fields = new JsonArray
        {
            EmbedField("Flight", S(x["flightNo"])),
            EmbedField("Route", S(x["route"])),
            EmbedField("Aircraft", J.Str(x["type"]) is { Length: > 0 } t ? t : S(x["aircraft"])),
            EmbedField("Phase", S(x["phase"])),
            EmbedField("Altitude", J.Num(x["altFt"]) is { } alt ? $"{alt:N0} ft" : "-"),
            EmbedField("Time", S(x["time"]).Replace('T', ' ').Split('.')[0] + "z"),
            EmbedField("Pilot", S(x["pilot"])),
            EmbedField("Reported by", pilot ? (J.Str(x["reportedBy"]) is { Length: > 0 } by ? by : "Flight crew") : $"Plane, detected automatically ({S(x["profile"])})"),
        };
        if (J.Str(x["system"]).Length > 0) fields.Add(EmbedField("System", J.Str(x["system"])));
        if (J.Str(x["remarks"]).Length > 0) fields.Add(new JsonObject { ["name"] = "Remarks", ["value"] = Clip(J.Str(x["remarks"]), 1000), ["inline"] = false });
        var title = pilot ? $"Aircraft fault: {Clip(message.Length > 0 ? message : label, 200)}" : $"Aircraft fault: {label}";
        var payload = new JsonObject
        {
            ["content"] = $"**{title}**",
            ["allowed_mentions"] = new JsonObject { ["parse"] = new JsonArray() },
            ["embeds"] = new JsonArray(new JsonObject
            {
                ["title"] = Clip(title, 250),
                ["color"] = color,
                ["fields"] = fields,
                ["footer"] = new JsonObject { ["text"] = $"NAVDECK EFB {EfbServer.Version} | Aircraft fault" },
            }),
        };
        var description = pilot ? (message.Length > 0 ? $"ECAM / EICAS: `{Clip(message.Replace("`", "'"), 300)}`" : "")
            : J.Str(x["key"]) is "mc" or "mw" ? "The pilot can add the ECAM / EICAS message from the EFB." : "";
        if (description.Length > 0) ((JsonObject)((JsonArray)payload["embeds"]!)[0]!)["description"] = description;
        return await PostAsync(_faultsWebhook!, payload, token);
    }

    private async Task<(Outcome, double?)> TrySendStatsAsync(JsonObject item, CancellationToken token)
    {
        var body = new JsonObject { ["app"] = "NAVDECK EFB", ["kind"] = "stats", ["row"] = item["row"]?.DeepClone() };
        try
        {
            using var content = new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json");
            using var response = await Http.PostAsync(_driveUrl, content, token);
            var text = await response.Content.ReadAsStringAsync(token);
            JsonObject? answer = null;
            try { answer = JsonNode.Parse(text) as JsonObject; } catch (Exception) { /* not the script's answer */ }
            if (answer is not null && J.Bool(answer["ok"], false)) return (Outcome.Sent, null);
            // an older script without the leaderboard answers "not allowed": keep it for when the script is updated
            return (Outcome.RetryLater, 3600);
        }
        catch (Exception) when (!token.IsCancellationRequested)
        {
            return (Outcome.RetryLater, null);
        }
    }

    // Live update card: what happened, where, and the figures that go with it.
    private async Task<(Outcome, double?)> TrySendLiveAsync(JsonObject item, CancellationToken token)
    {
        if (item["info"] is not JsonObject x) return (Outcome.Rejected, null);
        string S(string key) => J.Str(x[key]) is { Length: > 0 } v ? v : "-";
        var flight = J.Str(x["flightNo"]) is { Length: > 0 } n ? n : S("callsign");
        var route = $"{S("dep")} → {S("arr")}";
        var ev = J.Str(item["event"]);
        var (title, color) = ev switch
        {
            "pushback" => ($"{flight} pushed back from {S("dep")}", 0x4FD8FF),
            "takeoff" => ($"{flight} airborne from {S("dep")}", 0xFF4FD8),
            "landing" => ($"{flight} landed at {S("arr")}", 0x3EF0A0),
            "gatein" => ($"{flight} on blocks at {S("arr")}", 0xA0A2AB),
            "diversion" => ($"{flight} diverting to {S("arr")}", 0xFFB020),
            "order" => ($"{flight}: {(J.Str(x["orderKind"]) switch { "meal" => "meal order", "drinks" => "drinks order", _ => "duty-free order" })} from seat {S("seat")}", 0xFFC857),
            _ => ($"{flight} update", 0x4FD8FF),
        };
        var fields = new JsonArray
        {
            EmbedField("Route", route),
            EmbedField("Aircraft", string.Join(" ", new[] { J.Str(x["type"]), J.Str(x["reg"]) }.Where(v => v.Length > 0)) is { Length: > 0 } ac ? ac : "-"),
            EmbedField("Pilot", S("pic")),
        };
        void Add(string name, string? value) { if (!string.IsNullOrWhiteSpace(value)) fields.Add(EmbedField(name, value)); }
        switch (ev)
        {
            case "pushback": Add("Off blocks", J.Str(x["time"]) is { Length: > 15 } t1 ? t1[11..16] + "z" : null); Add("Scheduled", J.Str(x["std"]) is { Length: > 15 } std ? std[11..16] + "z" : null); Add("Passengers", J.Str(x["pax"])); break;
            case "takeoff": Add("Airborne", J.Str(x["time"]) is { Length: > 15 } t2 ? t2[11..16] + "z" : null); Add("Expected arrival", J.Str(x["eta"]) is { Length: > 15 } eta ? eta[11..16] + "z" : null); break;
            case "landing": Add("Landing rate", J.Num(x["rate"]) is { } r ? $"{r:N0} fpm ({J.Str(x["rating"])})" : null); Add("Runway", J.Str(x["runway"])); Add("Flight time", J.Str(x["flightTime"])); break;
            case "order": Add(J.Str(x["orderKind"]) switch { "meal" => "Meal", "drinks" => "Drinks", _ => "Duty free" }, Clip(J.Str(x["items"]), 1000)); Add("Total", J.Str(x["total"])); Add("Ordered", J.Str(x["time"]) is { Length: > 15 } t3 ? t3[11..16] + "z" : null); break;
            case "gatein": Add("Block time", J.Str(x["blockTime"])); Add("Fuel used", J.Str(x["fuelUsed"])); Add("Landing rate", J.Num(x["rate"]) is { } r2 ? $"{r2:N0} fpm" : null); break;
        }
        var payload = new JsonObject
        {
            ["username"] = "NAVDECK Live",
            ["allowed_mentions"] = new JsonObject { ["parse"] = new JsonArray() },
            ["embeds"] = new JsonArray(new JsonObject
            {
                ["title"] = Clip(title, 250),
                ["color"] = color,
                ["fields"] = fields,
                ["footer"] = new JsonObject { ["text"] = $"NAVDECK EFB {EfbServer.Version} | Live" },
                ["timestamp"] = J.Str(x["time"]) is { Length: > 0 } ts ? ts : J.Iso(DateTime.UtcNow),
            }),
        };
        return await PostAsync(_liveWebhook!, payload, token);
    }

    private static async Task<(Outcome, double?)> PostAsync(string webhook, JsonObject payload, CancellationToken token)
    {
        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(payload.ToJsonString(), System.Text.Encoding.UTF8, "application/json"), "payload_json");
        try
        {
            var url = webhook + (webhook.Contains('?') ? "&" : "?") + "wait=true";
            using var response = await Http.PostAsync(url, form, token);
            if (response.IsSuccessStatusCode) return (Outcome.Sent, null);
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
                return (Outcome.RetryLater, response.Headers.RetryAfter?.Delta?.TotalSeconds is { } s ? Math.Max(5, s) : 60);
            return response.StatusCode is HttpStatusCode.BadRequest ? (Outcome.Rejected, null) : (Outcome.RetryLater, null);
        }
        catch (Exception) when (!token.IsCancellationRequested)
        {
            return (Outcome.RetryLater, null);
        }
    }

    private static string Clip(string s, int max) => s.Length > max ? s[..(max - 1)] + "…" : s;

    private static JsonObject EmbedField(string name, string value) =>
        new() { ["name"] = name, ["value"] = value.Length > 1000 ? value[..1000] : value, ["inline"] = true };

    private static string FileName(JsonObject item)
    {
        var name = $"NAVDECK {J.Str(item["flight"])} {J.Str(item["route"])}".Trim();
        foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        return name.Replace(' ', '_') + ".pdf";
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _loop?.Wait(2000); } catch (Exception) { }
    }
}
