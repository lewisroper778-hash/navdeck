using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Logging;

namespace NavdeckEfb;

// The small web server inside the app. The Windows window and any tablet on the same network
// load the same pages from it and stay in step through /api/events.
internal sealed class EfbServer : IAsyncDisposable
{
    public const string Version = "3.1.0.1";
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private readonly Store _store;
    private readonly FlightEngine _engine;
    private WebApplication? _app;
    private readonly SemaphoreSlim _vatsimLock = new(1, 1);
    private string? _vatsimJson;
    private DateTime _vatsimAt = DateTime.MinValue;

    public int Port { get; private set; }
    public Func<string, Task<byte[]>>? PdfRenderer { get; set; }
    public ReportOutbox? Outbox { get; set; }
    private readonly Dictionary<string, DateTime> _ifeOrders = new();
    public Updater? Updater { get; set; }
    public LiveTraffic? Traffic { get; set; }
    public FlightEngine? Engine { get; set; }

    public EfbServer(Store store, FlightEngine engine)
    {
        _store = store;
        _engine = engine;
    }

    public async Task StartAsync(int preferredPort = 8640)
    {
        Exception? lastError = null;
        for (var port = preferredPort; port < preferredPort + 12; port++)
        {
            try
            {
                var app = Build(port);
                await app.StartAsync();
                _app = app;
                Port = port;
                return;
            }
            catch (Exception ex)
            {
                lastError = ex;        // port in use: try the next one
            }
        }
        throw new InvalidOperationException("No free network port for the EFB server.", lastError);
    }

    public IReadOnlyList<string> LanUrls()
    {
        var list = new List<string>();
        try
        {
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up || nic.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var a in nic.GetIPProperties().UnicastAddresses)
                    if (a.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(a.Address) && !a.Address.ToString().StartsWith("169.254."))
                        list.Add($"http://{a.Address}:{Port}");
            }
        }
        catch (Exception)
        {
            // Network details are only a convenience.
        }
        return list;
    }

    private WebApplication Build(int port)
    {
        var webDir = Path.Combine(AppContext.BaseDirectory, "web");
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { ContentRootPath = AppContext.BaseDirectory });
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(o =>
        {
            o.ListenAnyIP(port);
            o.Limits.MaxRequestBodySize = 1024L * 1024 * 1024;    // large manuals
        });
        var app = builder.Build();

        app.Use(async (ctx, next) =>
        {
            ctx.Response.Headers.CacheControl = "no-store";
            try
            {
                await next();
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                if (!ctx.Response.HasStarted) await Json(ctx, new JsonObject { ["error"] = ex.Message }, 500);
            }
        });

        if (Directory.Exists(webDir))
        {
            var files = new PhysicalFileProvider(webDir);
            app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
            app.UseStaticFiles(new StaticFileOptions { FileProvider = files });
        }
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = new PhysicalFileProvider(_store.LibraryDir),
            RequestPath = "/lib",
            ServeUnknownFileTypes = true,
        });

        app.MapGet("/api/state", ctx =>
        {
            JsonObject body;
            lock (_store.Gate)
            {
                body = new JsonObject
                {
                    ["flight"] = _store.Flight.DeepClone(),
                    ["settings"] = _store.Settings.DeepClone(),
                    ["library"] = _store.Library.DeepClone(),
                    ["safety"] = _store.Safety.DeepClone(),
                    ["history"] = _store.History.DeepClone(),
                    ["sim"] = _engine.Telemetry,
                    ["info"] = new JsonObject
                    {
                        ["version"] = Version,
                        ["outbox"] = Outbox?.Pending ?? 0,
                        ["reportsAvailable"] = Outbox?.Available ?? false,
                        ["driveAvailable"] = Outbox?.DriveAvailable ?? false,
                        ["update"] = Updater?.State(),
                        ["aiBuiltIn"] = AiDebrief.Available || (Outbox?.ScriptAvailable ?? false),
                        ["uploadTarget"] = Outbox?.UploadTarget ?? "",
                        ["liveAvailable"] = Outbox?.LiveAvailable ?? false,
                        ["urls"] = new JsonArray(LanUrls().Select(u => (JsonNode?)JsonValue.Create(u)).ToArray()),
                    },
                };
            }
            return Json(ctx, body);
        });

        app.MapGet("/api/events", async ctx =>
        {
            ctx.Response.Headers.ContentType = "text/event-stream";
            ctx.Response.Headers.CacheControl = "no-cache";
            var channel = _store.Subscribe();
            try
            {
                await ctx.Response.WriteAsync(": connected\n\n", ctx.RequestAborted);
                await ctx.Response.Body.FlushAsync(ctx.RequestAborted);
                await foreach (var message in channel.Reader.ReadAllAsync(ctx.RequestAborted))
                {
                    await ctx.Response.WriteAsync("data: " + message + "\n\n", ctx.RequestAborted);
                    await ctx.Response.Body.FlushAsync(ctx.RequestAborted);
                }
            }
            catch (OperationCanceledException)
            {
                // The screen was closed.
            }
            finally
            {
                _store.Unsubscribe(channel);
            }
        });

        app.MapPost("/api/patch", async ctx =>
        {
            var body = await Body(ctx);
            var doc = J.Str(body?["doc"]);
            if (body?["ops"] is not JsonArray ops || doc is not ("flight" or "settings" or "library" or "safety"))
            {
                await Json(ctx, new JsonObject { ["error"] = "Bad request" }, 400);
                return;
            }
            _store.ApplyOps(doc, ops);
            await Json(ctx, new JsonObject { ["ok"] = true });
        });

        // IFE orders (meal, drinks, duty free) from the passenger screen: posted to the live updates channel on Discord.
        // At most one post per seat and kind of order every 20 seconds, so a passenger tapping around does not flood it.
        app.MapPost("/api/ife/order", async ctx =>
        {
            var body = await Body(ctx) ?? new JsonObject();
            var kind = J.Str(body["kind"]);
            var seat = new string(J.Str(body["seat"]).Where(char.IsLetterOrDigit).Take(4).ToArray());
            var items = (body["items"] as JsonArray)?.Select(i => J.Str(i).Trim()).Where(i => i.Length > 0).Select(i => i.Length > 60 ? i[..60] : i).Take(12).ToList() ?? new();
            if (kind is not ("meal" or "drinks" or "dutyfree") || items.Count == 0)
            {
                await Json(ctx, new JsonObject { ["error"] = "Bad request" }, 400);
                return;
            }
            var key = kind + "|" + seat;
            var now = DateTime.UtcNow;
            bool tooSoon;
            lock (_ifeOrders) { tooSoon = _ifeOrders.TryGetValue(key, out var last) && (now - last).TotalSeconds < 20; if (!tooSoon) _ifeOrders[key] = now; }
            bool posted = false;
            if (!tooSoon && Outbox is not null && J.Bool(_store.Settings["liveUpdates"], true))
            {
                JsonObject info;
                lock (_store.Gate)
                {
                    var f = _store.Flight;
                    info = new JsonObject
                    {
                        ["flightNo"] = J.Str(f["flightNo"]), ["callsign"] = J.Str(f["callsign"]),
                        ["dep"] = J.Str(f["dep"]), ["arr"] = f["diversion"] is JsonObject dv ? J.Str(dv["to"]) : J.Str(f["arr"]),
                        ["type"] = J.Str(f["type"]), ["reg"] = J.Str(f["reg"]),
                        ["pic"] = (f["crew"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(c => J.Str(c["role"]) == "PIC") is { } pic ? J.Str(pic["name"]) : J.Str(_store.Settings["picName"]),
                        ["time"] = J.Iso(now),
                        ["orderKind"] = kind, ["seat"] = seat, ["items"] = string.Join("\n", items),
                        ["total"] = J.Str(body["total"]) is { Length: > 0 and <= 20 } tot ? tot : "",
                    };
                }
                posted = Outbox.EnqueueLive("order", info);
            }
            await Json(ctx, new JsonObject { ["ok"] = true, ["posted"] = posted });
        });

        app.MapPost("/api/flight/new", async ctx =>
        {
            var body = await Body(ctx);
            if (body?["flight"] is not JsonObject flight)
            {
                await Json(ctx, new JsonObject { ["error"] = "Bad request" }, 400);
                return;
            }
            _store.ReplaceFlight((JsonObject)flight.DeepClone());
            await Json(ctx, new JsonObject { ["ok"] = true });
        });

        app.MapPost("/api/flight/close", async ctx =>
        {
            var error = _store.CloseFlight();
            if (error is null) _ = AutoBackup.RunAsync(_store);   // a backup of the logbook with this flight in it
            var sending = false;
            if (error is null && Outbox is not null && J.Bool(_store.Settings["sendReports"], true))
            {
                JsonObject closed;
                lock (_store.Gate) closed = (JsonObject)_store.Flight.DeepClone();
                sending = Outbox.Enqueue(closed);
            }
            if (error is null && Outbox is not null && J.Bool(_store.Settings["driveUpload"], true))
            {
                JsonObject closed;
                lock (_store.Gate) closed = (JsonObject)_store.Flight.DeepClone();
                Outbox.EnqueueDrive(closed);
            }
            if (error is null) await Json(ctx, new JsonObject { ["ok"] = true, ["sending"] = sending });
            else await Json(ctx, new JsonObject { ["error"] = error }, 400);
        });

        // A fault the pilot reports by hand (any ECAM / EICAS message, including from add-ons the EFB cannot read).
        app.MapPost("/api/fault", async ctx =>
        {
            var body = await Body(ctx);
            var message = J.Str(body?["message"]).Trim();
            if (message.Length == 0)
            {
                await Json(ctx, new JsonObject { ["error"] = "Enter the ECAM / EICAS message or describe the fault." }, 400);
                return;
            }
            JsonObject fault;
            lock (_store.Gate)
            {
                if (_store.Flight["closed"] is not null)
                {
                    fault = new JsonObject();
                }
                else fault = _store.AddFault(new JsonObject
                {
                    ["key"] = "pilot",
                    ["label"] = "Pilot report",
                    ["level"] = "fault",
                    ["source"] = "pilot",
                    ["reportedBy"] = J.Str(body?["reportedBy"]).Trim() is { Length: > 0 and <= 40 } by ? by : "Flight crew",
                    ["message"] = message.Length > 300 ? message[..300] : message,
                    ["system"] = J.Str(body?["system"]).Trim(),
                    ["remarks"] = J.Str(body?["remarks"]).Trim(),
                    ["aircraft"] = J.Str(_store.Flight["type"]),
                    ["phase"] = Engine?.PhaseName() ?? "",
                    ["altFt"] = J.Num(body?["altFt"]),
                }, DateTime.UtcNow);
            }
            if (fault["id"] is null)
            {
                await Json(ctx, new JsonObject { ["error"] = "The flight is already closed." }, 400);
                return;
            }
            var sending = Outbox is not null && J.Bool(_store.Settings["sendReports"], true) && J.Bool(_store.Settings["sendFaults"], true) && Outbox.EnqueueFault(fault);
            _store.MarkFault(J.Str(fault["id"]), sending ? "sending" : "off");
            await Json(ctx, new JsonObject { ["ok"] = true, ["sending"] = sending });
        });

        app.MapPost("/api/safety/open", async ctx =>
        {
            var body = await Body(ctx);
            if (body is not JsonObject request || J.Str(request["type"]).Length == 0)
            {
                await Json(ctx, new JsonObject { ["error"] = "Bad request" }, 400);
                return;
            }
            await Json(ctx, _store.OpenSafety(request, DateTime.UtcNow));
        });

        app.MapPost("/api/safety/close", async ctx =>
        {
            var body = await Body(ctx);
            var id = J.Str(body?["id"]);
            if (body is not JsonObject request || id.Length == 0)
            {
                await Json(ctx, new JsonObject { ["error"] = "Bad request" }, 400);
                return;
            }
            var error = _store.CloseSafety(id, request, DateTime.UtcNow, out var closed);
            if (error is not null)
            {
                await Json(ctx, new JsonObject { ["error"] = error }, 400);
                return;
            }
            var sending = Outbox is not null && J.Bool(_store.Settings["sendReports"], true) && Outbox.EnqueueSafety(closed!);
            _store.MarkSafety(id, "discord", sending ? "sending" : "off");
            if (Outbox is not null && J.Bool(_store.Settings["driveUpload"], true)) Outbox.EnqueueSafetyDrive(closed!);
            await Json(ctx, new JsonObject { ["ok"] = true, ["sending"] = sending });
        });

        app.MapPost("/api/flight/undo-landing", async ctx =>
        {
            var error = _engine.UndoLanding();
            if (error is null) await Json(ctx, new JsonObject { ["ok"] = true });
            else await Json(ctx, new JsonObject { ["error"] = error }, 400);
        });

        // The pilot corrects the tracking phase: {"phase": "parked" | "taxiout" | "airborne" | "taxiin"}
        app.MapPost("/api/flight/phase", async ctx =>
        {
            var body = await Body(ctx);
            var error = _engine.SetPhase(J.Str(body?["phase"]));
            if (error is null) await Json(ctx, new JsonObject { ["ok"] = true });
            else await Json(ctx, new JsonObject { ["error"] = error }, 400);
        });

        // The tracking log, newest part, as text (Settings > Tracking log)
        app.MapGet("/api/tracking-log", async ctx =>
        {
            ctx.Response.ContentType = "text/plain; charset=utf-8";
            ctx.Response.Headers["Content-Disposition"] = "inline; filename=navdeck-tracking.log";
            var text = TrackLog.Tail();
            await ctx.Response.WriteAsync(text.Length > 0 ? text : "The tracking log is empty.");
        });

        app.MapGet("/api/history/{id}", async ctx =>
        {
            var json = _store.ReadArchived((string?)ctx.Request.RouteValues["id"] ?? "");
            if (json is null) await Json(ctx, new JsonObject { ["error"] = "Flight not found" }, 404);
            else await Text(ctx, json);
        });

        // Logbook import: {"source": "LittleNavmap", "flights": [{date, flightNo, dep, arr, type, reg, pic, blockMin, airMin, distanceNm, rate, times: {out, off, on, in}}]}
        app.MapPost("/api/logbook/import", async ctx =>
        {
            var body = await Body(ctx);
            if (body?["flights"] is not JsonArray rows || rows.Count == 0)
            {
                await Json(ctx, new JsonObject { ["error"] = "No flights to import." }, 400);
                return;
            }
            var (added, skipped) = _store.ImportFlights(rows, J.Str(body["source"]));
            TrackLog.Write($"Logbook import: {added} flights added, {skipped} skipped");
            await Json(ctx, new JsonObject { ["ok"] = true, ["added"] = added, ["skipped"] = skipped });
        });

        app.MapDelete("/api/history/{id}", async ctx =>
        {
            _store.DeleteArchived((string?)ctx.Request.RouteValues["id"] ?? "");
            await Json(ctx, new JsonObject { ["ok"] = true });
        });

        app.MapGet("/api/simbrief", async ctx =>
        {
            var user = ctx.Request.Query["user"].ToString().Trim();
            if (user.Length == 0)
            {
                await Json(ctx, new JsonObject { ["error"] = "No SimBrief username set." }, 400);
                return;
            }
            var key = user.All(char.IsDigit) ? "userid" : "username";
            using var response = await Http.GetAsync($"https://www.simbrief.com/api/xml.fetcher.php?{key}={Uri.EscapeDataString(user)}&json=1", ctx.RequestAborted);
            var text = await response.Content.ReadAsStringAsync(ctx.RequestAborted);
            if (!response.IsSuccessStatusCode || !text.TrimStart().StartsWith('{'))
                await Json(ctx, new JsonObject { ["error"] = "SimBrief did not return a flight plan for that user." }, 502);
            else await Text(ctx, text);
        });

        // Only the identity of the latest SimBrief plan (to tell the pilot a newer plan is ready).
        app.MapGet("/api/simbrief/latest", async ctx =>
        {
            var user = ctx.Request.Query["user"].ToString().Trim();
            if (user.Length == 0) { await Json(ctx, new JsonObject { ["error"] = "No SimBrief username set." }, 400); return; }
            try
            {
                var key = user.All(char.IsDigit) ? "userid" : "username";
                using var response = await Http.GetAsync($"https://www.simbrief.com/api/xml.fetcher.php?{key}={Uri.EscapeDataString(user)}&json=1", ctx.RequestAborted);
                var ofp = JsonNode.Parse(await response.Content.ReadAsStringAsync(ctx.RequestAborted)) as JsonObject;
                var p = ofp?["params"] as JsonObject;
                var g = ofp?["general"] as JsonObject;
                await Json(ctx, new JsonObject
                {
                    ["id"] = J.Str(p?["request_id"]) is { Length: > 0 } rid ? rid : J.Str(p?["time_generated"]),
                    ["generated"] = J.Str(p?["time_generated"]),
                    ["flightNo"] = J.Str(g?["icao_airline"]) + J.Str(g?["flight_number"]),
                    ["dep"] = J.Str(ofp?["origin"]?["icao_code"]),
                    ["arr"] = J.Str(ofp?["destination"]?["icao_code"]),
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ctx.RequestAborted.IsCancellationRequested)
            {
                await Json(ctx, new JsonObject { ["error"] = "SimBrief is not reachable right now." }, 502);
            }
        });

        // Weather briefing: METAR and TAF from the Aviation Weather Center (aviationweather.gov) plus the runways of
        // each airport for the crosswind. Cached for 10 minutes. ?ids=EGLL,EHAM,EBBR
        // Backup (Settings > Backup): download one, list the automatic ones, make one now, and restore
        app.MapGet("/api/backup", async ctx =>
        {
            var tmp = Path.Combine(Path.GetTempPath(), "NAVDECK-EFB-backup-" + Guid.NewGuid().ToString("N")[..8] + ".zip");
            try
            {
                var manifest = await Task.Run(() => _store.WriteBackup(tmp));
                lock (_store.Gate) { _store.Settings["lastBackup"] = J.Iso(DateTime.UtcNow); _store.Touch("settings"); }
                ctx.Response.ContentType = "application/zip";
                ctx.Response.Headers.ContentDisposition = $"attachment; filename=\"NAVDECK EFB backup {DateTime.Now:yyyy-MM-dd}.zip\"";
                ctx.Response.Headers["X-Navdeck-Flights"] = (J.Num(manifest["flights"]) ?? 0).ToString(System.Globalization.CultureInfo.InvariantCulture);
                await ctx.Response.SendFileAsync(tmp, ctx.RequestAborted);
            }
            finally { try { File.Delete(tmp); } catch (Exception) { } }
        });
        app.MapGet("/api/backup/list", async ctx =>
            await Json(ctx, new JsonObject { ["folder"] = AutoBackup.Folder, ["auto"] = AutoBackup.On(_store), ["backups"] = AutoBackup.List() }));
        app.MapPost("/api/backup/now", async ctx =>
        {
            var m = await AutoBackup.RunAsync(_store, force: true);
            if (m is null) await Json(ctx, new JsonObject { ["error"] = "The backup could not be made. Is the Documents folder available?" }, 500);
            else await Json(ctx, m);
        });
        // restore: ?file= one of the backups in the folder, or the backup file itself as the request body
        app.MapPost("/api/backup/restore", async ctx =>
        {
            var everything = ctx.Request.Query["everything"] == "1";
            var name = ctx.Request.Query["file"].ToString();
            string? path = null, tmp = null;
            try
            {
                if (name.Length > 0) path = AutoBackup.PathOf(name);
                else
                {
                    tmp = Path.Combine(Path.GetTempPath(), "NAVDECK-EFB-restore-" + Guid.NewGuid().ToString("N")[..8] + ".zip");
                    await using (var fs = File.Create(tmp)) await ctx.Request.Body.CopyToAsync(fs, ctx.RequestAborted);
                    path = tmp;
                }
                if (path is null) { await Json(ctx, new JsonObject { ["error"] = "That backup was not found." }, 404); return; }
                JsonObject result;
                try { result = await Task.Run(() => _store.RestoreBackup(path, everything)); }
                catch (InvalidDataException) { result = new JsonObject { ["error"] = "This file is not a NAVDECK EFB backup, or it is damaged." }; }
                await Json(ctx, result, result["error"] is null ? 200 : 400);
            }
            finally { if (tmp is not null) try { File.Delete(tmp); } catch (Exception) { } }
        });

        // App updates: check now (Settings), and install now (the Update now button)
        app.MapPost("/api/update/check", async ctx =>
        {
            if (Updater is null) { await Json(ctx, new JsonObject { ["error"] = "Updates are not available in this version." }, 503); return; }
            try { await Updater.CheckAsync(ctx.RequestAborted); }
            catch (Exception ex) when (ex is not OperationCanceledException) { await Json(ctx, new JsonObject { ["error"] = "GitHub could not be reached. Check the internet connection." }, 502); return; }
            await Json(ctx, Updater.State());
        });
        app.MapPost("/api/update/install", async ctx =>
        {
            if (Updater is null) { await Json(ctx, new JsonObject { ["error"] = "Updates are not available in this version." }, 503); return; }
            if (!Updater.SafeNow()) { await Json(ctx, new JsonObject { ["error"] = "Finish the flight first: updates are not installed between pushback and on blocks." }, 409); return; }
            var updater = Updater;
            _ = Task.Run(async () => { await updater.InstallAsync(CancellationToken.None); });   // runs on after this answer
            await Json(ctx, new JsonObject { ["ok"] = true });
        });

        // Built-in AI debrief, through the NAVDECK Google script (which holds the AI key, so it is never in the app).
        app.MapPost("/api/ai/debrief", async ctx =>
        {
            var body = await Body(ctx);
            var facts = J.Str(body?["facts"]);
            var check = J.Bool(body?["check"], false);
            if (!check && facts.Length == 0) { await Json(ctx, new JsonObject { ["error"] = "Bad request" }, 400); return; }
            if (AiDebrief.Available)
            {
                // the key built into this version: straight to Groq
                JsonObject result;
                try { result = await AiDebrief.AskAsync(facts, J.Str(body?["prompt"]), check, ctx.RequestAborted); }
                catch (Exception ex) when (ex is not OperationCanceledException || !ctx.RequestAborted.IsCancellationRequested)
                { result = new JsonObject { ["ok"] = false, ["error"] = "The NAVDECK AI could not be reached. Check the internet connection." }; }
                await Json(ctx, result);
                return;
            }
            if (Outbox?.ScriptAvailable != true) { await Json(ctx, new JsonObject { ["error"] = "The built-in AI is not set up in this version." }, 503); return; }
            string? text = null;
            try { text = await Outbox.AiDebriefAsync(facts, J.Str(body?["prompt"]), J.Str(body?["pilot"]), check, ctx.RequestAborted); }
            catch (Exception ex) when (ex is not OperationCanceledException || !ctx.RequestAborted.IsCancellationRequested) { }
            if (text is null) await Json(ctx, new JsonObject { ["error"] = "The NAVDECK AI could not be reached. Try again later." }, 502);
            else await Text(ctx, text);
        });

        app.MapGet("/api/weather", async ctx =>
        {
            var ids = ctx.Request.Query["ids"].ToString().ToUpperInvariant().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(x => x.Length == 4 && x.All(char.IsLetterOrDigit)).Distinct().Take(6).ToArray();
            if (ids.Length == 0) { await Json(ctx, new JsonObject { ["error"] = "No airports." }, 400); return; }
            try
            {
                // fresh=1: the pilot pressed Refresh, fetch again now; source=vatsim: the reports VATSIM uses (METAR only)
                var fresh = ctx.Request.Query["fresh"] == "1";
                var vatsim = string.Equals(ctx.Request.Query["source"], "vatsim", StringComparison.OrdinalIgnoreCase);
                var result = vatsim ? await VatsimMetarsAsync(ids, fresh, ctx.RequestAborted) : await WeatherAsync(ids, ctx.RequestAborted, fresh);
                await Json(ctx, result);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ctx.RequestAborted.IsCancellationRequested)
            {
                await Json(ctx, new JsonObject { ["error"] = "The weather service is not reachable right now." }, 502);
            }
        });

        // other NAVDECK pilots flying now, for the live map and the dashboard globe
        app.MapGet("/api/traffic", async ctx => await Json(ctx, Traffic?.Snapshot() ?? new JsonObject { ["available"] = false, ["pilots"] = new JsonArray() }));

        app.MapGet("/api/vatsim", async ctx =>
        {
            try
            {
                await Text(ctx, await VatsimAsync(ctx.RequestAborted));
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ctx.RequestAborted.IsCancellationRequested)
            {
                await Json(ctx, new JsonObject { ["error"] = "VATSIM is not reachable right now." }, 502);
            }
        });

        // Adds the airport and navigation charges now (normally added automatically on blocks).
        app.MapPost("/api/gsx/charges", async ctx =>
        {
            bool added;
            lock (_store.Gate)
            {
                added = _store.Flight["closed"] is null && FlightEngine.AddAirportCharges(_store, _store.Flight, DateTime.UtcNow);
                if (added) _store.Touch("flight");
            }
            await Json(ctx, added ? new JsonObject { ["ok"] = true } : new JsonObject { ["error"] = "Airport charges are already on this flight, or the plan has no weights or passengers to charge for." }, added ? 200 : 400);
        });

        app.MapGet("/api/gsx/probe", async ctx =>
        {
            var host = ctx.Request.Query["host"].ToString();
            if (host.Length == 0) host = "127.0.0.1";
            int.TryParse(ctx.Request.Query["port"].ToString(), out var port);
            var found = 0;
            foreach (var candidate in new[] { port, 8380 }.Where(p => p is > 0 and < 65536).Distinct())
            {
                try
                {
                    using var probe = new HttpClient { Timeout = TimeSpan.FromSeconds(1.5) };
                    using var r = await probe.GetAsync($"http://{host}:{candidate}/", ctx.RequestAborted);
                    found = candidate;
                    break;
                }
                catch (Exception) when (!ctx.RequestAborted.IsCancellationRequested)
                {
                    // nothing listening on this port
                }
            }
            await Json(ctx, new JsonObject { ["ok"] = found > 0, ["port"] = found });
        });

        app.MapGet("/api/lib/list", async ctx =>
        {
            var root = LibraryRoot(ctx.Request.Query["kind"].ToString());
            var list = new JsonArray();
            if (root is not null && Directory.Exists(root))
            {
                foreach (var file in Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories).OrderBy(x => x, StringComparer.OrdinalIgnoreCase))
                {
                    var info = new FileInfo(file);
                    list.Add(new JsonObject
                    {
                        ["path"] = Path.GetRelativePath(root, file).Replace('\\', '/'),
                        ["size"] = info.Length,
                        ["modified"] = J.Iso(info.LastWriteTimeUtc),
                    });
                }
            }
            await Text(ctx, list.ToJsonString());
        });

        app.MapPut("/api/lib/file", async ctx =>
        {
            var full = LibraryPath(ctx.Request.Query["kind"].ToString(), ctx.Request.Query["path"].ToString());
            if (full is null || !IsAllowedFile(full))
            {
                await Json(ctx, new JsonObject { ["error"] = "Only PDF, JPG and PNG files can be added." }, 400);
                return;
            }
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            var tmp = full + ".uploading";
            await using (var target = File.Create(tmp))
                await ctx.Request.Body.CopyToAsync(target, ctx.RequestAborted);
            File.Move(tmp, full, overwrite: true);
            await Json(ctx, new JsonObject { ["ok"] = true });
        });

        app.MapDelete("/api/lib/file", async ctx =>
        {
            var full = LibraryPath(ctx.Request.Query["kind"].ToString(), ctx.Request.Query["path"].ToString());
            if (full is not null && File.Exists(full)) File.Delete(full);
            await Json(ctx, new JsonObject { ["ok"] = true });
        });

        app.MapGet("/api/report.pdf", async ctx =>
        {
            if (PdfRenderer is null)
            {
                await Json(ctx, new JsonObject { ["error"] = "PDF export is not available." }, 501);
                return;
            }
            var id = new string(ctx.Request.Query["id"].ToString().Where(char.IsLetterOrDigit).Take(40).ToArray());
            var pdf = await PdfRenderer(id);
            ctx.Response.ContentType = "application/pdf";
            ctx.Response.Headers.ContentDisposition = "attachment; filename=\"NAVDECK journey log.pdf\"";
            await ctx.Response.Body.WriteAsync(pdf, ctx.RequestAborted);
        });

        return app;
    }

    // The VATSIM network feed, trimmed to what the Live section shows. Fetched at most every 15 seconds.
    private async Task<string> VatsimAsync(CancellationToken token)
    {
        if (_vatsimJson is { } fresh && DateTime.UtcNow - _vatsimAt < TimeSpan.FromSeconds(15)) return fresh;
        await _vatsimLock.WaitAsync(token);
        try
        {
            if (_vatsimJson is { } again && DateTime.UtcNow - _vatsimAt < TimeSpan.FromSeconds(15)) return again;
            try
            {
                using var response = await Http.GetAsync("https://data.vatsim.net/v3/vatsim-data.json", token);
                response.EnsureSuccessStatusCode();
                await using var stream = await response.Content.ReadAsStreamAsync(token);
                using var doc = await System.Text.Json.JsonDocument.ParseAsync(stream, cancellationToken: token);
                var pilots = new JsonArray();
                if (doc.RootElement.TryGetProperty("pilots", out var list))
                {
                    foreach (var p in list.EnumerateArray())
                    {
                        string S(System.Text.Json.JsonElement e, string name) =>
                            e.ValueKind == System.Text.Json.JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.String ? v.GetString() ?? "" : "";
                        double N(string name) =>
                            p.TryGetProperty(name, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.Number ? v.GetDouble() : 0;
                        var plan = p.TryGetProperty("flight_plan", out var fp) ? fp : default;
                        var depPos = _engine.Runways?.AirportPosition(S(plan, "departure"));
                        var arrPos = _engine.Runways?.AirportPosition(S(plan, "arrival"));
                        pilots.Add(new JsonObject
                        {
                            ["cid"] = N("cid"),
                            ["callsign"] = S(p, "callsign"),
                            ["name"] = S(p, "name"),
                            ["lat"] = N("latitude"),
                            ["lon"] = N("longitude"),
                            ["alt"] = N("altitude"),
                            ["gs"] = N("groundspeed"),
                            ["hdg"] = N("heading"),
                            ["dep"] = S(plan, "departure"),
                            ["arr"] = S(plan, "arrival"),
                            ["aircraft"] = S(plan, "aircraft_short"),
                            ["planAlt"] = S(plan, "altitude"),
                            ["rules"] = S(plan, "flight_rules"),
                            ["squawk"] = S(p, "transponder"),
                            ["logon"] = S(p, "logon_time"),
                            ["depPos"] = depPos is { } dp ? new JsonArray(Math.Round(dp.Lat, 4), Math.Round(dp.Lon, 4)) : null,
                            ["arrPos"] = arrPos is { } ap ? new JsonArray(Math.Round(ap.Lat, 4), Math.Round(ap.Lon, 4)) : null,
                        });
                    }
                }
                var updated = doc.RootElement.TryGetProperty("general", out var general) ? S2(general, "update_timestamp") : "";
                _vatsimJson = new JsonObject { ["updated"] = updated, ["fetched"] = J.Iso(DateTime.UtcNow), ["pilots"] = pilots }.ToJsonString();
                _vatsimAt = DateTime.UtcNow;
            }
            catch (Exception) when (_vatsimJson is not null && !token.IsCancellationRequested)
            {
                // Keep showing the last good data; try again on the next request.
                _vatsimAt = DateTime.UtcNow - TimeSpan.FromSeconds(10);
            }
            return _vatsimJson ?? throw new InvalidOperationException("VATSIM data unavailable");
        }
        finally
        {
            _vatsimLock.Release();
        }
    }

    private static string S2(System.Text.Json.JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.String ? v.GetString() ?? "" : "";

    private string? LibraryRoot(string kind) =>
        kind == "docs" ? Path.Combine(_store.LibraryDir, kind) : null;

    // Keeps uploads and deletes inside the library folder.
    private string? LibraryPath(string kind, string relative)
    {
        var root = LibraryRoot(kind);
        if (root is null || string.IsNullOrWhiteSpace(relative)) return null;
        var parts = relative.Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0 || parts.Length > 6) return null;
        var invalid = Path.GetInvalidFileNameChars();
        foreach (var part in parts)
            if (part is "." or ".." || part.IndexOfAny(invalid) >= 0) return null;
        var full = Path.GetFullPath(Path.Combine(new[] { root }.Concat(parts).ToArray()));
        return full.StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ? full : null;
    }

    private static bool IsAllowedFile(string path) =>
        Path.GetExtension(path).ToLowerInvariant() is ".pdf" or ".png" or ".jpg" or ".jpeg";

    private readonly Dictionary<string, (DateTime At, JsonNode? Metar, JsonNode? Taf)> _wx = new();
    private readonly SemaphoreSlim _wxGate = new(1, 1);

    private readonly Dictionary<string, (DateTime At, string? Raw)> _vatsimWx = new();
    // VATSIM's weather (metar.vatsim.net): the raw METAR lines, decoded in the app. Kept 5 minutes unless refreshed.
    private async Task<JsonObject> VatsimMetarsAsync(string[] ids, bool fresh, CancellationToken token)
    {
        await _wxGate.WaitAsync(token);
        try
        {
            var stale = ids.Where(id => fresh || !_vatsimWx.TryGetValue(id, out var c) || DateTime.UtcNow - c.At > TimeSpan.FromMinutes(5)).ToArray();
            if (stale.Length > 0)
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, $"https://metar.vatsim.net/{string.Join(",", stale)}");
                req.Headers.UserAgent.ParseAdd($"NAVDECK-EFB/{Version}");
                using var res = await Http.SendAsync(req, token);
                var text = res.IsSuccessStatusCode ? await res.Content.ReadAsStringAsync(token) : "";
                var lines = text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
                foreach (var id in stale)
                    _vatsimWx[id] = (DateTime.UtcNow, lines.FirstOrDefault(l => l.StartsWith(id + " ", StringComparison.Ordinal)));
            }
            var db = _engine.Runways;
            var airports = new JsonObject();
            foreach (var id in ids)
            {
                _vatsimWx.TryGetValue(id, out var c);
                var rwys = new JsonArray();
                if (db is not null)
                    foreach (var r in db.Runways(id)) rwys.Add(new JsonObject { ["id"] = r.Ident, ["hdg"] = r.HeadingTrue, ["lengthM"] = r.LengthM });
                airports[id] = new JsonObject { ["raw"] = c.Raw, ["runways"] = rwys };
            }
            return new JsonObject { ["fetched"] = J.Iso(DateTime.UtcNow), ["source"] = "vatsim", ["airports"] = airports };
        }
        finally
        {
            _wxGate.Release();
        }
    }

    private async Task<JsonObject> WeatherAsync(string[] ids, CancellationToken token, bool fresh = false)
    {
        await _wxGate.WaitAsync(token);
        try
        {
            var stale = ids.Where(id => fresh || !_wx.TryGetValue(id, out var c) || DateTime.UtcNow - c.At > TimeSpan.FromMinutes(10)).ToArray();
            if (stale.Length > 0)
            {
                var list = string.Join(",", stale);
                async Task<JsonArray> Get(string what)
                {
                    using var req = new HttpRequestMessage(HttpMethod.Get, $"https://aviationweather.gov/api/data/{what}?ids={list}&format=json");
                    req.Headers.UserAgent.ParseAdd($"NAVDECK-EFB/{Version}");
                    using var res = await Http.SendAsync(req, token);
                    var text = await res.Content.ReadAsStringAsync(token);
                    return res.IsSuccessStatusCode && text.TrimStart().StartsWith('[') ? (JsonNode.Parse(text) as JsonArray ?? new JsonArray()) : new JsonArray();
                }
                var metars = await Get("metar");
                var tafs = await Get("taf");
                foreach (var id in stale)
                {
                    var m = metars.OfType<JsonObject>().FirstOrDefault(x => J.Str(x["icaoId"]) == id);
                    var t = tafs.OfType<JsonObject>().FirstOrDefault(x => J.Str(x["icaoId"]) == id);
                    _wx[id] = (DateTime.UtcNow, m?.DeepClone(), t?.DeepClone());
                }
            }
            var db = _engine.Runways;
            var outObj = new JsonObject { ["fetched"] = J.Iso(DateTime.UtcNow) };
            var airports = new JsonObject();
            foreach (var id in ids)
            {
                _wx.TryGetValue(id, out var c);
                var rwys = new JsonArray();
                if (db is not null)
                    foreach (var r in db.Runways(id)) rwys.Add(new JsonObject { ["id"] = r.Ident, ["hdg"] = r.HeadingTrue, ["lengthM"] = r.LengthM });
                airports[id] = new JsonObject { ["metar"] = c.Metar?.DeepClone(), ["taf"] = c.Taf?.DeepClone(), ["runways"] = rwys };
            }
            outObj["airports"] = airports;
            return outObj;
        }
        finally
        {
            _wxGate.Release();
        }
    }

    private static async Task<JsonObject?> Body(HttpContext ctx)
    {
        try
        {
            using var reader = new StreamReader(ctx.Request.Body);
            return JsonNode.Parse(await reader.ReadToEndAsync(ctx.RequestAborted)) as JsonObject;
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static Task Json(HttpContext ctx, JsonObject body, int status = 200) => Text(ctx, body.ToJsonString(), status);

    private static Task Text(HttpContext ctx, string json, int status = 200)
    {
        ctx.Response.StatusCode = status;
        ctx.Response.ContentType = "application/json; charset=utf-8";
        return ctx.Response.WriteAsync(json, ctx.RequestAborted);
    }

    public async ValueTask DisposeAsync()
    {
        if (_app is not null)
        {
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                await _app.StopAsync(cts.Token);
            }
            catch (Exception) { }
            await _app.DisposeAsync();
        }
    }
}
