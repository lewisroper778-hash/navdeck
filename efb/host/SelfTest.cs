using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;

namespace NavdeckEfb;

// "NavdeckEFB.exe --selftest <folder>": flies a simulated Gatwick - Heathrow flight through the real
// flight engine, runway database, storage and local server, then writes a report. Used by the build.
internal static class SelfTest
{
    public static int Run(string outDir)
    {
        var log = new StringBuilder();
        var ok = true;
        void Check(bool condition, string name)
        {
            log.AppendLine((condition ? "PASS  " : "FAIL  ") + name);
            if (!condition) ok = false;
        }

        try
        {
            Directory.CreateDirectory(outDir);
            var dataDir = Path.Combine(outDir, "data");
            if (Directory.Exists(dataDir)) Directory.Delete(dataDir, true);

            var sw = Stopwatch.StartNew();
            var db = RunwayDb.LoadEmbedded();
            log.AppendLine($"Runway database: {db.RunwayEnds:N0} runway ends in {sw.ElapsedMilliseconds} ms");
            Check(db.RunwayEnds > 20000, "runway database loaded");
            var egll = db.AirportPosition("EGLL");
            Check(egll is { } egllPos && Math.Abs(egllPos.Lat - 51.47) < 0.05 && Math.Abs(egllPos.Lon + 0.46) < 0.08 && db.AirportPosition("ZZZZ") is null,
                "airport positions for the Live map routes (EGLL " + (egll is { } egllAt ? $"{egllAt.Lat:F2}, {egllAt.Lon:F2}" : "missing") + ")");
            var thr = db.FindEnd("EGLL", "27R") ?? throw new InvalidOperationException("EGLL 27R missing");
            var gat = db.FindEnd("EGKK", "08R") ?? throw new InvalidOperationException("EGKK 08R missing");

            using var store = new Store(dataDir);
            TrackLog.Init(dataDir);
            var engine = new FlightEngine(store, Task.FromResult(db));
            var liveEvents = new List<string>();
            engine.LiveSink = (ev, _) => { lock (liveEvents) liveEvents.Add(ev); };

            // bundled QRH and FCOM manuals are added to Documents once, and a deleted one is not re-added
            var docsDir = Path.Combine(store.LibraryDir, "docs");
            var manuals = Directory.Exists(docsDir) ? Directory.GetFiles(docsDir, "*.pdf", SearchOption.AllDirectories) : Array.Empty<string>();
            Check(manuals.Count(m => m.EndsWith(" QRH.pdf")) >= 30 && manuals.Count(m => m.EndsWith(" FCOM.pdf")) >= 30, $"QRH and FCOM manuals in Documents ({manuals.Length} files)");
            var sample = manuals.FirstOrDefault(m => m.Contains("A320neo QRH"));
            Check(sample is not null, "A320neo QRH is filed under its family folder");
            if (sample is not null)
            {
                File.Delete(sample);
                Check(store.SeedManuals(Path.Combine(AppContext.BaseDirectory, "manuals")) == 0 && !File.Exists(sample), "a deleted manual is not added back");
            }

            // flight plan: two fixes on the way, then the arrival airport
            var runwayBearing = Bearing(thr.Lat, thr.Lon, thr.OtherLat, thr.OtherLon);
            var takeoffPoint = MoveBy(gat.Lat, gat.Lon, 80, 600);
            var approachStart = MoveBy(thr.Lat, thr.Lon, (runwayBearing + 180) % 360, 8000);
            (double Lat, double Lon) Along(double k) => (takeoffPoint.Lat + (approachStart.Lat - takeoffPoint.Lat) * k, takeoffPoint.Lon + (approachStart.Lon - takeoffPoint.Lon) * k);
            var f1 = Along(0.3);
            var f2 = Along(0.65);
            var flight = Store.NewFlight();
            flight["flightNo"] = "BAW123";
            flight["dep"] = "EGKK";
            flight["arr"] = "EGLL";
            flight["fuel"] = new JsonObject { ["planTakeoff"] = 9000.0, ["planLanding"] = 8300.0 };
            flight["navlog"] = new JsonArray(
                Fix("WILLO", "wpt", f1, 240, 8800),
                Fix("MIMFO", "wpt", f2, 420, 8600),
                Fix("EGLL", "apt", (thr.Lat, thr.Lon), 900, 8300));
            store.ReplaceFlight(flight);
            store.ApplyOps("settings", new JsonArray(new JsonObject { ["op"] = "set", ["path"] = new JsonArray("fuelCheckMin"), ["value"] = 5 }));
            store.ApplyOps("settings", new JsonArray(new JsonObject { ["op"] = "set", ["path"] = new JsonArray("picName"), ["value"] = "Lewis Test" }));
            bool picSet;
            lock (store.Gate) picSet = (store.Flight["crew"] as JsonArray)?.OfType<JsonObject>().Any(c => J.Str(c["role"]) == "PIC" && J.Str(c["name"]) == "Lewis Test") == true;
            Check(picSet, "the pilot's name becomes PIC as soon as it is entered");
            var next = Store.NewFlight();
            next["crew"] = new JsonArray(new JsonObject { ["role"] = "PIC", ["name"] = "Random SimBrief Name" }, new JsonObject { ["role"] = "FO", ["name"] = "A N Other" });
            var keep = store.Flight;
            store.ReplaceFlight(next);
            lock (store.Gate) picSet = J.Str((store.Flight["crew"] as JsonArray)?[0]?["name"]) == "Lewis Test" && (store.Flight["crew"] as JsonArray)?.Count == 2;
            Check(picSet, "every new sector has the pilot's name as PIC");
            store.ReplaceFlight(keep);

            double fuelLb = 18000;
            var clock = new DateTime(2026, 11, 16, 10, 0, 0, DateTimeKind.Utc);
            Sample S(bool ground, double gs, (double Lat, double Lon) p, double alt, double ra, double vs, bool brake = false, double td = 0, bool engines = true) =>
                new(ground, gs, td, brake, (int)fuelLb, p.Lat, p.Lon, alt, runwayBearing, ra, vs, engines);
            void Step(Sample s, double seconds)
            {
                clock = clock.AddSeconds(seconds);
                engine.Feed(s, clock, null, "Airbus A320neo");
            }
            JsonObject F() => store.Flight;
            double? Fuel(string key) => J.Num(F()["fuel"]?[key]);

            // parked, refuelled by 1,500 kg
            var gate = MoveBy(gat.Lat, gat.Lon, 180, 800);
            for (var i = 0; i < 5; i++) Step(S(true, 0, gate, 200, 0, 0, brake: true), 1);
            for (var i = 0; i < 20; i++) { fuelLb += 1500 / 0.45359237 / 20; Step(S(true, 0, gate, 200, 0, 0, brake: true), 3); }
            for (var i = 0; i < 20; i++) Step(S(true, 0, gate, 200, 0, 0, brake: true), 5);
            var receipts = F()["gsx"]?["receipts"] as JsonArray;
            Check(receipts?.Count == 1 && J.Str(receipts[0]?["type"]) == "Fuel", "fuel uplift saved as a receipt automatically");

            // ground service receipts from GSX and airport charges
            {
                var watch = new GsxServiceWatch();
                var seen = new List<string>();
                foreach (var st in new[] { 1, 4, 5, 5, 6, 6, 1 })
                    seen.AddRange(watch.Update(new Dictionary<string, double> { ["FSDT_GSX_DEPARTURE_STATE"] = st, ["FSDT_GSX_BOARDING_STATE"] = 6 }));
                Check(seen.SequenceEqual(new[] { "Pushback" }), "a GSX pushback that is requested then completed gets one receipt (services already completed do not)");
                var plan = new JsonObject
                {
                    ["dep"] = "EGLL", ["arr"] = "EHAM", ["distanceNm"] = 200.0,
                    ["plan"] = new JsonObject { ["maxTow"] = 79000.0, ["pax"] = 150.0 },
                    ["load"] = new JsonObject { ["final"] = new JsonObject { ["pax"] = 160.0 } },
                };
                var rates = new JsonObject { ["currency"] = "EUR" };
                var charges = GroundCharges.AirportCharges(plan, rates, clock);
                double Amount(string type) => J.Num(charges.FirstOrDefault(c => J.Str(c["type"]) == type)?["amount"]) ?? -1;
                Check(charges.Count == 4 && Amount("Landing fee") == 1185 && Amount("Ground handling") == 1422 && Amount("Passenger charges") == 4000
                      && Math.Abs(Amount("Navigation charges") - 442.31) < 0.6, $"airport charges worked out from the plan ({string.Join(", ", charges.Select(c => $"{J.Str(c["type"])} {J.Num(c["amount"])}"))})");
                var board = GroundCharges.ServiceReceipt("Boarding", plan, rates, clock);
                Check(J.Num(board?["amount"]) == 800 && J.Str(board?["text"]).Contains("160 passengers"), "boarding receipt uses the final passenger figure");
                JsonObject Ac(string type, double? mtowKg) => new() { ["type"] = type, ["dep"] = "EGLL", ["plan"] = new JsonObject { ["maxTow"] = mtowKg } };
                double Push(JsonObject f) => J.Num(GroundCharges.ServiceReceipt("Pushback", f, rates, clock)?["amount"]) ?? 0;
                Check(Push(Ac("AT76", 23000)) == 250 && Push(Ac("CRJ9", 38330)) == 375 && Push(Ac("A20N", 79000)) == 500
                      && Push(Ac("B77W", 351530)) == 1000 && Push(Ac("B748", 447700)) == 1500 && Push(Ac("A388", null)) == 1500 && Push(Ac("B789", null)) == 1000,
                      "service prices differ by aircraft size (ATR, CRJ, A320neo, 777, 747, A380, 787)");
            }

            // go-around detection on its own, with synthetic approaches (samples every 0.25 s)
            {
                int Fly(bool raWorks, bool? gear, params (double FromAgl, double ToAgl, double Fpm)[] legs)
                {
                    var d = new GoAroundDetector();
                    var t = new DateTime(2026, 11, 16, 12, 0, 0, DateTimeKind.Utc);
                    const double elev = 250;
                    var found = 0;
                    foreach (var (from, to, fpm) in legs)
                    {
                        var steps = Math.Max(1, (int)Math.Round(Math.Abs(to - from) / Math.Abs(fpm) * 60 / 0.25));
                        for (var k = 1; k <= steps; k++)
                        {
                            var agl = from + (to - from) * k / steps;
                            t = t.AddSeconds(0.25);
                            var sample = new Sample(false, 140, 0, false, 10000, 51.4, -0.4, agl + elev, 270,
                                raWorks ? agl : 0, raWorks ? fpm : 0, true, elev, gear);
                            if (d.Update(sample, t, airborne: true) is not null) found++;
                        }
                    }
                    return found;
                }
                Check(Fly(true, true, (3000, 2900, -800), (2900, 350, -800), (350, 2500, 1500)) == 1, "go-around near minimums detected once");
                Check(Fly(false, null, (3000, 2900, -800), (2900, 350, -800), (350, 2500, 1500)) == 1, "go-around detected when the radio altimeter reads nothing");
                Check(Fly(true, true, (3000, 1800, -700), (1800, 3000, 1200)) == 1, "go-around from 1,800 ft with the gear down detected");
                Check(Fly(true, null, (3000, 700, -900), (700, 900, 600), (900, 2000, 800)) == 1, "slow go-around (600-800 fpm) detected");
                Check(Fly(true, false, (3000, 2200, -700), (2200, 3000, 1000)) == 0, "climbing on vectors before the approach is not a go-around");
                Check(Fly(true, true, (3000, 600, -800), (600, 625, 500), (625, 0.5, -700)) == 0, "a turbulence bump on final is not a go-around");
                Check(Fly(true, null, (0.5, 3500, 2000)) == 0, "the climb after take-off is not a go-around");
            }

            // taxi out, take-off, cruise, approach
            var pos = gate;
            for (var i = 0; i < 60; i++) { pos = MoveBy(pos.Lat, pos.Lon, 90, 8); Step(S(true, 15, pos, 200, 0, 0), 1); }
            Check(J.Str(F()["times"]?["out"]).Length > 0 && Fuel("out") is > 0, "off-blocks time and fuel recorded");
            Check(F()["load"] is not JsonObject || (F()["load"]?["sheetSig"] is JsonObject && F()["load"]?["lidSig"] is JsonObject && F()["load"]?["final"] is JsonObject),
                "load sheet issued and signed automatically at pushback");
            for (var i = 0; i < 8; i++) Step(S(true, 60 + i * 12, takeoffPoint, 200, 0, 0), 1);
            for (var i = 0; i <= 108; i++)
            {
                fuelLb -= 6;
                var alt = Math.Min(5000, 200 + i * 60.0);
                Step(S(false, 250, Along(i / 108.0), alt, alt, 1800), 5);
            }
            Check(J.Str(F()["times"]?["off"]).Length > 0, "take-off time recorded");

            // accidental wheel contact on a low pass, then climbing away again
            var pass = MoveBy(thr.Lat, thr.Lon, runwayBearing, 900);
            Step(S(false, 140, pass, 120, 40, -300), 1);
            Step(S(true, 138, MoveBy(pass.Lat, pass.Lon, runwayBearing, 70), 80, 0, 0, td: -260), 1);
            Step(S(true, 136, MoveBy(pass.Lat, pass.Lon, runwayBearing, 140), 80, 0, 0), 1);
            for (var i = 1; i <= 6; i++) Step(S(false, 145, MoveBy(pass.Lat, pass.Lon, runwayBearing, 140 + i * 75), 80 + i * 90, i * 90, 1800), 1);
            Check(J.Str(F()["times"]?["on"]).Length == 0 && F()["landing"] is null, "an accidental touchdown is not taken as the landing");
            Check(engine.Stage == Stage.Airborne, "the flight continues after a touch-and-go");
            var tg = F()["goArounds"] as JsonArray;
            Check(tg?.Count == 1 && J.Str(tg[0]?["kind"]) == "touch-and-go", "touch-and-go recorded once (needs a reason before closing)");

            // the app is restarted in the air and picks the flight up again
            var restarted = new FlightEngine(store, Task.FromResult(db));
            restarted.Feed(S(false, 250, Along(0.99), 5000, 5000, 0), clock.AddSeconds(1), null, "Airbus A320neo");
            Check(restarted.Stage == Stage.Airborne, "a restart in the air resumes the flight");

            // a wrong landing left behind by an older version is cleared when the app starts in the air
            store.ApplyOps("flight", new JsonArray(
                new JsonObject { ["op"] = "set", ["path"] = new JsonArray("times", "on"), ["value"] = J.Iso(clock) },
                new JsonObject { ["op"] = "set", ["path"] = new JsonArray("fuel", "on"), ["value"] = 5000.0 },
                new JsonObject { ["op"] = "set", ["path"] = new JsonArray("landing"), ["value"] = new JsonObject { ["rate"] = 90 } }));
            var updated = new FlightEngine(store, Task.FromResult(db));
            updated.Feed(S(false, 250, Along(0.99), 5000, 5000, 0), clock.AddSeconds(2), null, "Airbus A320neo");
            Check(updated.Stage == Stage.Airborne && J.Str(F()["times"]?["on"]).Length == 0 && F()["landing"] is null && J.Num(F()["fuel"]?["on"]) is null,
                "a stale landing is cleared automatically when the app starts in the air");

            // approach analysis: a steady 3° approach is stable; a fast, steep, high one is not
            {
                static JsonObject? Fly(double speedAt1000, double sinkAt1000, double highBy)
                {
                    var apm = new ApproachMonitor();
                    var t0 = new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc);
                    // touchdown at 51.0 N, 0.0 E, approaching from the south
                    for (var i = 0; i <= 120; i++)
                    {
                        var distNm = 7.5 - i * 7.5 / 120;
                        var agl = distNm * 318 + (distNm < 3.5 && distNm > 1.2 ? highBy : 0);
                        var lat = 51.0 - distNm / 60.0;
                        var near1000 = agl is <= 1100 and >= 900;
                        var ias = near1000 ? speedAt1000 : 140;
                        var vs = near1000 ? -sinkAt1000 : -740;
                        apm.Add(new Sample(false, 140, 0, false, 10000, lat, 0, agl + 300, 0, agl, vs, true, 300, true, ias), t0.AddSeconds(i * 2));
                    }
                    return apm.Analyse(51.0, 0.0);
                }
                var apGood = Fly(140, 740, 0);
                Check(apGood is not null && J.Bool(apGood["stable"], false) && J.Num(apGood["vapp"]) == 140 && (J.Num(apGood["score"]) ?? 0) >= 85,
                    "approach analysis: a steady 3° approach is stable at 1,000 and 500 ft");
                var apBad = Fly(175, 1500, 400);
                var apReasons = apBad?["gates"]?[0]?["reasons"]?.ToJsonString() ?? "";
                Check(apBad is not null && !J.Bool(apBad["stable"], true) && apReasons.Contains("sink rate") && apReasons.Contains("fast") && apReasons.Contains("high"),
                    "approach analysis: fast, steep and high at 1,000 ft is unstable with reasons");
            }

            // backup and restore: a fresh install gets every flight and the hours back, once; nothing escapes the library
            {
                var srcDir = Path.Combine(outDir, "data-backup-src");
                var dstDir = Path.Combine(outDir, "data-backup-dst");
                foreach (var d in new[] { srcDir, dstDir }) if (Directory.Exists(d)) Directory.Delete(d, true);
                var zipPath = Path.Combine(outDir, "backup-test.zip");
                using (var src = new Store(srcDir))
                {
                    src.ImportFlights(new JsonArray(
                        new JsonObject { ["date"] = "2025-06-01T08:00:00Z", ["flightNo"] = "BAW1", ["dep"] = "EGLL", ["arr"] = "EGPH", ["blockMin"] = 80 },
                        new JsonObject { ["date"] = "2025-06-02T08:00:00Z", ["flightNo"] = "BAW2", ["dep"] = "EGPH", ["arr"] = "EGLL", ["blockMin"] = 85 }), "Test");
                    lock (src.Gate) { src.Settings["picName"] = "Test Pilot"; src.Touch("settings"); }
                    File.WriteAllText(Path.Combine(src.LibraryDir, "docs", "my-notes.txt"), "notes");
                    src.WriteBackup(zipPath);
                }
                var info = Store.ReadBackupInfo(zipPath);
                Check(info is not null && J.Num(info["flights"]) == 2 && Math.Abs((J.Num(info["hours"]) ?? 0) - 2.8) < 0.11, "a backup says how many flights and hours it holds");
                using var dst = new Store(dstDir);
                var r1 = dst.RestoreBackup(zipPath, everything: true);
                var r2 = dst.RestoreBackup(zipPath, everything: true);
                Check(J.Num(r1["added"]) == 2 && dst.History.Count == 2 && J.Str(dst.Settings["picName"]) == "Test Pilot" && File.Exists(Path.Combine(dst.LibraryDir, "docs", "my-notes.txt")),
                    "restoring a backup on a fresh install brings back the flights, the settings and the documents");
                Check(J.Num(r2["added"]) == 0 && J.Num(r2["skipped"]) == 2 && dst.History.Count == 2, "restoring the same backup again adds nothing twice");
                var evil = Path.Combine(outDir, "backup-evil.zip");
                using (var z = System.IO.Compression.ZipFile.Open(evil, System.IO.Compression.ZipArchiveMode.Create))
                {
                    using (var w = new StreamWriter(z.CreateEntry("navdeck-backup.json").Open())) w.Write("{\"app\":\"NAVDECK EFB\",\"kind\":\"backup\"}");
                    using (var w = new StreamWriter(z.CreateEntry("library/docs/../../escaped.txt").Open())) w.Write("x");
                }
                dst.RestoreBackup(evil, everything: true);
                Check(!File.Exists(Path.Combine(dstDir, "escaped.txt")) && !File.Exists(Path.Combine(outDir, "escaped.txt")), "a backup cannot put files outside the documents library");
                var notBackup = Path.Combine(outDir, "not-backup.zip");
                using (var z = System.IO.Compression.ZipFile.Open(notBackup, System.IO.Compression.ZipArchiveMode.Create)) z.CreateEntry("hello.txt");
                Check(dst.RestoreBackup(notBackup, everything: true)["error"] is not null, "a zip that is not a NAVDECK backup is refused");
            }

            // logbook import: past flights are added once and marked imported
            {
                var impDir = Path.Combine(outDir, "data-import");
                if (Directory.Exists(impDir)) Directory.Delete(impDir, true);
                using var istore = new Store(impDir);
                var impRows = new JsonArray(
                    new JsonObject { ["date"] = "2025-05-01T08:10:00Z", ["flightNo"] = "EZY123", ["dep"] = "egkk", ["arr"] = "LFPG", ["type"] = "a320", ["blockMin"] = 75, ["airMin"] = 55, ["rate"] = 180 },
                    new JsonObject { ["date"] = "2025-05-02T10:00:00Z", ["dep"] = "LFPG", ["arr"] = "EGKK", ["blockMin"] = 70 },
                    new JsonObject { ["date"] = "not a date", ["dep"] = "EGLL" });
                var impFirst = istore.ImportFlights(impRows, "Test");
                var impAgain = istore.ImportFlights(impRows, "Test");
                var impH0 = istore.History.OfType<JsonObject>().FirstOrDefault(x => J.Str(x["flightNo"]) == "EZY123");
                Check(impFirst == (2, 1) && impAgain == (0, 3) && istore.History.Count == 2, "logbook import adds valid flights once and skips repeats and bad rows");
                Check(impH0 is not null && J.Bool(impH0["imported"], false) && J.Num(impH0["blockMs"]) == 75 * 60000 && J.Num(impH0["airMs"]) == 55 * 60000 && J.Num(impH0["rate"]) == 180 && J.Str(impH0["dep"]) == "EGKK",
                    "imported flight has its block time, air time and landing rate in the logbook");
            }

            // SimConnect: the native library ships with the app and loads; with no simulator running it just reports "not open"
            {
                Check(File.Exists(Path.Combine(AppContext.BaseDirectory, "SimConnect.dll")), "SimConnect.dll is installed next to the app");
                using var sc = new SimConnectLink();
                var opened = sc.TryOpen();
                Check(!opened && !sc.IsOpen && (sc.LastError is null || !sc.LastError.Contains("SimConnect.dll")), "SimConnect loads and waits for the simulator: " + (sc.LastError ?? "no simulator"));
            }

            // a variable the simulator does not have must never stop the others (3.1.0 lost all tracking this way)
            {
                var set = new SimVarSet(new[] { ("A", "number"), ("B", "number"), ("C", "number") });
                Check(set.Read(new double[] { 1, 2, 3 }) is [1, 2, 3], "SimConnect readings are matched to their names");
                Check(set.Read(new double[] { 1, 2 }) is null, "an incomplete SimConnect answer is not used");
                Check(set.Reject(1) == "B" && set.Reject(1) is null, "a name the simulator does not have is reported once");
                Check(set.Read(new double[] { 1, 3 }) is [1, double.NaN, 3], "one unknown name does not block or shift the other readings");
                set.Reset();
                Check(set.Read(new double[] { 1, 2, 3 }) is [1, 2, 3], "a new connection asks for every name again");
            }

            // before the first reading the pilot sees what is missing, and the first reading clears it
            {
                var waitDir = Path.Combine(outDir, "data-waiting");
                if (Directory.Exists(waitDir)) Directory.Delete(waitDir, true);
                using var ws = new Store(waitDir);
                var we = new FlightEngine(ws, Task.FromResult(db));
                we.Waiting("sim");
                Check(J.Str(we.Telemetry["waiting"]) == "sim" && !J.Bool(we.Telemetry["connected"], true), "the app says it cannot find the simulator");
                we.Waiting("loading");
                Check(J.Str(we.Telemetry["waiting"]) == "loading", "the app says it is waiting for the flight to load");
                we.Feed(new Sample(true, 0, 0, true, 12000, 51.47, -0.46, 80), DateTime.UtcNow, null, "Airbus A320neo");
                we.Waiting("loading");
                Check(J.Bool(we.Telemetry["connected"], false) && we.Telemetry["deck"] is null, "tracking starts with the first reading, with or without the Flight deck extras");
            }

            // a level approach over a valley (the ground drops away by 700 ft) is not a go-around
            {
                var gd = new GoAroundDetector();
                var gt = new DateTime(2026, 11, 16, 12, 0, 0, DateTimeKind.Utc);
                var gaFound = 0;
                double alt = 3500;
                for (var k = 0; k < 400; k++)          // descend at 800 fpm from 3,500 ft to 2,300 ft over 1,000 ft ground
                {
                    gt = gt.AddSeconds(0.25); alt -= 800 / 240.0;
                    if (alt < 2300) alt = 2300;
                    if (gd.Update(new Sample(false, 160, 0, false, 10000, 51.4, -0.4, alt, 270, alt - 1000, alt > 2300 ? -800 : 0, true, 1000, true), gt, true) is not null) gaFound++;
                }
                for (var k = 0; k < 240; k++)          // level at 2,300 ft while the ground falls from 1,000 ft to 300 ft
                {
                    gt = gt.AddSeconds(0.25);
                    var ground = Math.Max(300, 1000 - k * 6.0);
                    if (gd.Update(new Sample(false, 160, 0, false, 10000, 51.4, -0.4, 2300, 270, 2300 - ground, 0, true, ground, true), gt, true) is not null) gaFound++;
                }
                Check(gaFound == 0, "flying level over falling ground is not a go-around");
            }

            // app updates: only a newer release is offered, and its notes are shown without the install instructions
            {
                Check(Updater.IsNewer("99.0.0", 1) && !Updater.IsNewer("0.0.1", 99999) && !Updater.IsNewer(EfbServer.Version, 0),
                    "an update is offered only for a newer version (or a newer build of this version)");
                var notes = Updater.WhatsNew("## NAVDECK EFB\n\n**Download:** run it.\n\n### What's new\n- Replay map\n\nSHA-256: `" + new string('a', 64) + "`");
                Check(notes.Contains("Replay map") && !notes.Contains("SHA-256") && !notes.Contains("Download"), "the update's notes show what is new, not the install steps");
                var list = (JsonArray)JsonNode.Parse("""[{"tag_name":"desktop-206"},{"tag_name":"efb-v3.0.0-build123"},{"tag_name":"efb-v3.0.1-build130","draft":true},{"tag_name":"efb-v2.1.4-build116"}]""")!;
                var newest = Updater.NewestEfb(list);
                Check(newest is { Version: "3.0.0", Build: 123 }, "updates come from the newest EFB release, not NAVDECK Desktop's or a draft");
                var small = (JsonArray)JsonNode.Parse("""[{"tag_name":"efb-v3.1.0-build160","name":"NAVDECK EFB V3 (3.1.0)"},{"tag_name":"efb-v3.1.0-build170","name":"NAVDECK EFB V3 (3.1.0.1)"}]""")!;
                Check(Updater.NewestEfb(small) is { Version: "3.1.0.1", Build: 170 }, "a small fix is found by its build and shown with its full number");
                Check(System.Text.RegularExpressions.Regex.IsMatch($"efb-v{string.Join('.', EfbServer.Version.Split('.').Take(3))}-build1", @"^efb-v(\d+\.\d+\.\d+)-build(\d+)$"), "copies already installed can read this version's tag");
            }

            // tracking always starts cleanly for a newly loaded flight (separate store, so the main flight is untouched)
            {
                var trackDir = Path.Combine(outDir, "data-tracking");
                if (Directory.Exists(trackDir)) Directory.Delete(trackDir, true);
                using var ts = new Store(trackDir);
                var te = new FlightEngine(ts, Task.FromResult(db));
                var t = clock.AddHours(2);
                void Feed2(Sample smp, double seconds) { t = t.AddSeconds(seconds); te.Feed(smp, t, null, "Airbus A320neo"); }
                JsonObject Load2(string no)
                {
                    var nf = Store.NewFlight();
                    nf["flightNo"] = no; nf["dep"] = "EGKK"; nf["arr"] = "EGLL";
                    ts.ReplaceFlight(nf);
                    return nf;
                }
                string T2(string k) { lock (ts.Gate) return J.Str(ts.Flight["times"]?[k]); }

                // a flight abandoned in the air, then a new flight loaded at the gate: no false landing, pushback recorded
                Load2("TST1");
                Feed2(S(false, 250, Along(0.5), 5000, 5000, 0), 1);
                te.SetPhase("airborne");
                Load2("TST2");
                for (var i = 0; i < 15; i++) Feed2(S(true, 0, gate, 200, 0, 0, brake: true), 1);
                Check(te.Stage == Stage.Parked && T2("on").Length == 0 && T2("in").Length == 0,
                    "a new flight loaded at the gate after an abandoned one starts at the gate (no false landing)");
                // a one-off speed jump while the simulator places the aircraft is not a pushback
                Feed2(S(true, 30, gate, 200, 0, 0), 1);
                Feed2(S(true, 0, gate, 200, 0, 0, brake: true), 1);
                Check(te.Stage == Stage.Parked && T2("out").Length == 0, "a one-off speed jump while loading is not taken as pushback");
                // a real pushback, then the aircraft is moved far away before take-off: off blocks cleared, recorded again
                var p2 = gate;
                for (var i = 0; i < 6; i++) { p2 = MoveBy(p2.Lat, p2.Lon, 90, 2); Feed2(S(true, 4, p2, 200, 0, 0), 1); }
                Check(te.Stage == Stage.TaxiOut && T2("out").Length > 0, "a real pushback is recorded after a few seconds of movement");
                var far = MoveBy(gate.Lat, gate.Lon, 0, 30000);
                Feed2(S(true, 0, far, 200, 0, 0, brake: true), 1);
                Check(te.Stage == Stage.Parked && T2("out").Length == 0, "moving the aircraft to a new place before take-off waits for the pushback again");
                // a flight loaded in the air with nothing recorded is tracked from there
                Load2("TST3");
                Feed2(S(false, 250, Along(0.5), 5000, 5000, 0), 1);
                Check(te.Stage == Stage.Airborne, "a flight loaded after take-off is tracked as airborne");
                // the pilot can correct the phase
                Check(te.SetPhase("taxiout") is null && te.Stage == Stage.TaxiOut && te.SetPhase("nonsense") is not null, "the pilot can set the tracking phase by hand");
                Check(File.Exists(Path.Combine(dataDir, "logs", "tracking.log")) && TrackLog.Tail().Contains("Phase set by the pilot") && TrackLog.Tail().Contains("Aircraft moved"),
                    "what the tracking did is written to the tracking log");
            }
            var nav = (JsonArray)F()["navlog"]!;
            Check(J.Str(nav[0]?["ata"]).Length > 0 && J.Str(nav[1]?["ata"]).Length > 0, "both fixes passed with a time");
            Check(J.Num(nav[0]?["fob"]) is > 0 && J.Num(nav[1]?["fob"]) is > 0, "fuel on board logged at each fix");
            Check(J.Num(nav[0]?["alt"]) is > 0 && J.Num(nav[1]?["alt"]) is > 0, "altitude logged at each fix");
            Check(J.Str(nav[2]?["ata"]).Length == 0, "arrival airport not marked before landing");
            Check((F()["fuelChecks"] as JsonArray)?.Count >= 1, "automatic fuel check recorded");

            for (var i = 0; i < 60; i++)
            {
                var p = MoveBy(thr.Lat, thr.Lon, runwayBearing, -8000 + i * (8396.0 / 60));
                var alt = Math.Max(15, 2400 - i * 40.0);
                Step(S(false, 140, p, alt, alt, -700), 2);
            }
            var touchCentre = MoveBy(thr.Lat, thr.Lon, runwayBearing, 396);
            var touch = MoveBy(touchCentre.Lat, touchCentre.Lon, (runwayBearing + 90) % 360, 3);
            // the simulator's touchdown value says 520 fpm, frame by frame it was 180: the frame-by-frame figure counts
            Step(S(true, 135, touch, 80, 0, -180, td: -520) with { FrameTouchdownFpm = 180, FrameTouchdownG = 1.18 }, 1);
            pos = touch;
            for (var i = 0; i < 30; i++) { pos = MoveBy(pos.Lat, pos.Lon, runwayBearing, 60 - i); Step(S(true, Math.Max(15, 120 - i * 4), pos, 80, 0, 0), 1); }

            var landing = F()["landing"] as JsonObject;
            Check(J.Time(F()["times"]?["on"]) is { } onTime && onTime < clock.AddSeconds(-20), "landing time is the moment of touchdown, not when it was confirmed");
            Check(J.Num(landing?["rate"]) == 180, $"landing rate measured frame by frame, not the simulator's higher touchdown value: {J.Num(landing?["rate"])}");
            {
                // frame-by-frame touchdown capture
                var tc = new TouchdownCapture();
                tc.Frame(false, -700, 400, 1.0);
                for (var ft = 300; ft > 0; ft -= 10) tc.Frame(false, ft > 40 ? -700 : -150, ft, 1.0);
                tc.Frame(true, -20, 0, 1.25);
                for (var i = 0; i < 10; i++) tc.Frame(true, 0, 0, i == 3 ? 1.4 : 1.05);
                Check(tc.ContactFpm == 150 && tc.ContactPeakG == 1.4, $"touchdown measured in the frame before the wheels touched: {tc.ContactFpm} fpm, {tc.ContactPeakG} G");
                tc.Frame(false, 120, 6, 1.0); tc.Frame(false, -400, 2, 1.0); tc.Frame(true, 0, 0, 1.6);
                Check(tc.ContactFpm == 150 && tc.ContactPeakG == 1.4, "a bounce keeps the first touchdown");
                tc.Frame(false, 900, 60, 1.0);
                Check(double.IsNaN(tc.ContactFpm), "climbing away (touch-and-go) forgets the last touchdown");
                tc.Frame(false, -220, 3, 1.0); tc.Frame(true, 0, 0, 1.2);
                Check(tc.ContactFpm == 220, "the next touchdown after a touch-and-go is measured");
                var fresh = new TouchdownCapture();
                fresh.Frame(true, 0, 0, 1.0); fresh.Frame(false, -300, 5, 1.0); fresh.Frame(true, 0, 0, 1.0);
                Check(double.IsNaN(fresh.ContactFpm), "no landing is measured before the aircraft has been well above the ground");
                var gap = new TouchdownCapture();
                gap.Frame(false, -500, 100, 1.0); gap.Frame(false, -150, 4, 1.0); gap.Gap(); gap.Frame(true, 0, 0, 1.0);
                Check(double.IsNaN(gap.ContactFpm), "after a gap in the frames the touchdown is not guessed");
                Check(FlightTracker.SimRate(432, 142) == 142 && FlightTracker.SimRate(450, 400) == 450 && FlightTracker.SimRate(null, 210) == 210 && FlightTracker.SimRate(180, null) == 180,
                    "without frame data, a simulator touchdown value far above the last vertical speed is not used");
            }
            Check((F()["track"] as JsonArray)?.Count is int pts && pts >= 3, $"route flown recorded for the journey log map ({(F()["track"] as JsonArray)?.Count ?? 0} points)");
            Check(J.Str(landing?["runway"]) == "27R" && J.Str(landing?["airport"]) == "EGLL", $"runway {J.Str(landing?["runway"])} {J.Str(landing?["airport"])}");
            Check(J.Num(landing?["distFt"]) is { } dist && Math.Abs(dist - 1299) < 120, $"touchdown {J.Num(landing?["distFt"])} ft from threshold");
            Check(J.Num(landing?["offsetFt"]) is { } off && off > 4 && off < 16, $"touchdown {J.Num(landing?["offsetFt"])} ft right of centreline");
            Check(J.Str(nav[2]?["ata"]).Length > 0, "arrival airport gets the landing time and fuel");

            for (var i = 0; i < 60; i++) { pos = MoveBy(pos.Lat, pos.Lon, 180, 5); Step(S(true, 12, pos, 80, 0, 0), 5); }
            for (var i = 0; i < 10; i++) Step(S(true, 0, pos, 80, 0, 0, brake: true), 5);
            Check(J.Str(F()["times"]?["in"]).Length > 0 && Fuel("in") is > 0, "on-blocks time and fuel recorded");
            Check(F()["parked"] is null, "not parked while the engines still run");
            for (var i = 0; i < 3; i++) Step(S(true, 0, pos, 80, 0, 0, brake: true, engines: false), 5);
            Check(Fuel("out") > Fuel("in"), "fuel burned is positive");
            Check(J.Str(F()["parked"]).Length > 0, "parked with engines shut down is recorded, so the EFB asks to sign and close");
            {
                var load = new JsonObject { ["seats"] = 180, ["booked"] = 170, ["bagsBooked"] = 150, ["bagWeight"] = 15, ["cargo"] = 800, ["edition"] = 0 };
                var demo = new JsonObject { ["load"] = load, ["crew"] = new JsonArray(new JsonObject { ["role"] = "PIC", ["name"] = "Lewis Test" }) };
                bool signed;
                lock (store.Gate) signed = Paperwork.SignAtPushback(store, demo, clock);
                Check(signed && J.Num(load["final"]?["pax"]) is > 150 and <= 180 && J.Str(load["sheetSig"]?["name"]) == "Lewis Test" && J.Str(load["lidSig"]?["image"]).StartsWith("data:image/svg+xml;base64,"),
                    "pushback issues the final load sheet and signs the load sheet and LID in the PIC's name");
            }

            // closing rules
            lock (store.Gate)
                ((JsonArray)F()["goArounds"]!).Add(new JsonObject { ["time"] = J.Iso(clock), ["raFt"] = 400.0, ["reason"] = "" });
            Check(store.CloseFlight() is not null, "cannot close before signing");
            store.ApplyOps("flight", new JsonArray(new JsonObject { ["op"] = "set", ["path"] = new JsonArray("closed"), ["value"] = new JsonObject { ["name"] = "TEST", ["signature"] = "data:image/png;base64,AA==", ["time"] = J.Iso(clock) } }));
            Check(store.CloseFlight() is { } why && why.Contains("go-around"), "cannot close while a go-around reason is missing");
            store.ApplyOps("flight", new JsonArray(new JsonObject { ["op"] = "set", ["path"] = new JsonArray("goArounds", 0, "reason"), ["value"] = "Accidental touchdown" }));
            Check(store.CloseFlight() is { } stillMissing && stillMissing.Contains("go-around"), "every go-around and touch-and-go needs a reason");
            store.ApplyOps("flight", new JsonArray(new JsonObject { ["op"] = "set", ["path"] = new JsonArray("goArounds", 1, "reason"), ["value"] = "Unstable approach" }));
            Check(store.CloseFlight() is { } needsFlaps && needsFlaps.Contains("flap"), "takeoff and landing flaps are required before closing");
            store.ApplyOps("flight", new JsonArray(new JsonObject { ["op"] = "set", ["path"] = new JsonArray("flaps"), ["value"] = new JsonObject { ["takeoff"] = "1+F", ["landing"] = "FULL" } }));
            Check(store.CloseFlight() is { } needsReport && needsReport.Contains("safety report") && needsReport.Contains("go-around"), "a go-around makes a safety report mandatory before closing");
            {
                string flightId;
                lock (store.Gate) flightId = J.Str(store.Flight["id"]);
                var ga = store.OpenSafety(new JsonObject
                {
                    ["type"] = "unstable", ["typeName"] = "Unstable approach / go-around", ["openedBy"] = "TEST",
                    ["flight"] = new JsonObject { ["id"] = flightId, ["flightNo"] = "BAW123" },
                }, clock);
                Check(store.CloseFlight() is { } stillOpen && stillOpen.Contains("safety report"), "an open (not closed) safety report is not enough");
                store.ApplyOps("safety", new JsonArray(
                    new JsonObject { ["op"] = "set", ["path"] = new JsonArray("reports", J.Str(ga["id"]), "severity"), ["value"] = "Low" },
                    new JsonObject { ["op"] = "set", ["path"] = new JsonArray("reports", J.Str(ga["id"]), "narrative"), ["value"] = "Unstable at 1000 ft, went around." }));
                Check(store.CloseSafety(J.Str(ga["id"]), new JsonObject { ["name"] = "TEST", ["outcome"] = "No further action" }, clock, out _) is null, "go-around safety report closed");
                var hard = new JsonObject { ["id"] = "x1", ["goArounds"] = new JsonArray(), ["landing"] = new JsonObject { ["rate"] = 650 }, ["fuel"] = new JsonObject { ["on"] = 1400.0 } };
                List<Store.RequiredReport> need;
                lock (store.Gate) need = store.RequiredSafety(hard);
                Check(need.Select(n => n.Type).SequenceEqual(new[] { "hardlanding", "fuel" }), "hard landing (600 fpm) and landing below 1,500 kg need a report");
                JsonObject Td(double dist, double off) => new() { ["id"] = "td", ["goArounds"] = new JsonArray(), ["landing"] = new JsonObject { ["rate"] = 150, ["runway"] = "27L", ["distFt"] = dist, ["offsetFt"] = off, ["lengthFt"] = 12800, ["widthFt"] = 164 } };
                List<string> TdNeed(JsonObject fl) { lock (store.Gate) return store.RequiredSafety(fl).Select(n => n.Type).ToList(); }
                Check(TdNeed(Td(1400, 4)).Count == 0, "touchdown inside the zone needs no report");
                Check(TdNeed(Td(3600, 0)).SequenceEqual(new[] { "tdz" }) && Store.TouchdownZoneMiss(Td(3600, 0))!.Contains("600 ft beyond"), "landing long, past the touchdown zone, needs a report: " + Store.TouchdownZoneMiss(Td(3600, 0)));
                Check(TdNeed(Td(-120, 0)).SequenceEqual(new[] { "tdz" }) && TdNeed(Td(1500, 95)).SequenceEqual(new[] { "tdz" }), "landing short, or off the side of the runway, needs a report");
                var diverted = Td(1400, 4); diverted["diversion"] = new JsonObject { ["to"] = "EGKK", ["reason"] = "Fog at destination" };
                Check(TdNeed(diverted).SequenceEqual(new[] { "diversion" }), "a diverted flight needs a diversion report");
                JsonObject Light(double outKg, double onKg, double? reserve) => new()
                {
                    ["id"] = "ga", ["goArounds"] = new JsonArray(), ["landing"] = new JsonObject { ["rate"] = 150 },
                    ["fuel"] = new JsonObject { ["out"] = outKg, ["on"] = onKg, ["planReserve"] = reserve },
                };
                int gaNone, gaLow, atr, jet;
                lock (store.Gate)
                {
                    gaNone = store.RequiredSafety(Light(180, 110, null)).Count;
                    gaLow = store.RequiredSafety(Light(180, 35, 45)).Count(n => n.Type == "fuel");
                    atr = store.RequiredSafety(Light(2600, 1100, 600)).Count;
                    jet = store.RequiredSafety(Light(9000, 1400, 1100)).Count(n => n.Type == "fuel");
                }
                Check(gaNone == 0 && atr == 0, "light aircraft (general aviation) are not held to the 1,500 kg minimum");
                Check(gaLow == 1 && jet == 1, "light aircraft below their planned final reserve, and airliners below 1,500 kg, still need a report");
            }
            Check(store.CloseFlight() is null, "closes once signed, the reason is entered and the safety report is closed");
            Check(store.History.Count == 1, "closed flight added to the logbook");

            // journey log is posted to the Discord webhook (a stand-in here): first Discord is busy, then it accepts
            {
                var port = 18700 + Environment.ProcessId % 200;
                using var listener = new System.Net.HttpListener();
                listener.Prefixes.Add($"http://localhost:{port}/");
                listener.Start();
                var bodies = new List<string>();
                var answers = new Queue<int>(new[] { 503, 200 });
                var serving = Task.Run(async () =>
                {
                    while (listener.IsListening)
                    {
                        System.Net.HttpListenerContext ctx;
                        try { ctx = await listener.GetContextAsync(); } catch (Exception) { return; }
                        using (var reader = new StreamReader(ctx.Request.InputStream, Encoding.Latin1))
                            lock (bodies) bodies.Add(ctx.Request.Url?.PathAndQuery + "\n" + reader.ReadToEnd());
                        ctx.Response.StatusCode = answers.Count > 0 ? answers.Dequeue() : 200;
                        ctx.Response.Close();
                    }
                });
                Check(string.Join(",", liveEvents.Where(e => e is "pushback" or "takeoff" or "landing" or "gatein").Distinct()) == "pushback,takeoff,landing,gatein",
                    "live flight updates at pushback, take-off, landing and on blocks (" + string.Join(",", liveEvents) + ")");
                using var noWebhook = new ReportOutbox(store, "not a link", useBuiltIn: false);
                JsonObject probe;
                lock (store.Gate) probe = (JsonObject)store.Flight.DeepClone();
                Check(!noWebhook.Available && !noWebhook.Enqueue(probe), "an app built without the Discord link does not queue reports");
                foreach (var f in Directory.EnumerateFiles(Path.Combine(dataDir, "outbox"), "*.json")) File.Delete(f);

                using var outbox = new ReportOutbox(store, $"http://localhost:{port}/api/webhooks/123/token", safetyWebhookUrl: $"http://localhost:{port}/api/webhooks/456/safety", faultsWebhookUrl: $"http://localhost:{port}/api/webhooks/789/faults")
                {
                    PdfRenderer = _ => Task.FromResult(Encoding.ASCII.GetBytes("%PDF-1.7 selftest journey log")),
                };
                JsonObject closedFlight;
                lock (store.Gate) closedFlight = (JsonObject)store.Flight.DeepClone();
                outbox.Enqueue(closedFlight);
                Check(outbox.Pending == 1, "closed flight's journey log queued for the NAVDECK Discord");
                var first = outbox.SendDueAsync().GetAwaiter().GetResult();
                Check(first == 0 && outbox.Pending == 1, "kept in the outbox while Discord is busy");
                var second = outbox.SendDueAsync(ignoreSchedule: true).GetAwaiter().GetResult();
                Check(second == 1 && outbox.Pending == 0, "posted once Discord accepts it");
                string last;
                lock (bodies) last = bodies.Count > 0 ? bodies[^1] : "";
                Check(last.StartsWith("/api/webhooks/123/token?wait=true") && last.Contains("payload_json") && last.Contains("files[0]") &&
                      last.Contains("%PDF-1.7 selftest journey log") && last.Contains("BAW123") && last.Contains("EGKK-EGLL"),
                    "Discord message carries the PDF, flight and route");
                Check(last.Contains("\"allowed_mentions\":{\"parse\":[]}"), "the message can never ping anyone");

                // Google Drive upload through the Apps Script stand-in: refused when not from the EFB, saved with a pilot/year path
                {
                    var drivePort = port + 300;
                    using var drive = new System.Net.HttpListener();
                    drive.Prefixes.Add($"http://localhost:{drivePort}/");
                    drive.Start();
                    var uploads = new List<JsonObject>();
                    var driveServing = Task.Run(async () =>
                    {
                        while (drive.IsListening)
                        {
                            System.Net.HttpListenerContext ctx;
                            try { ctx = await drive.GetContextAsync(); } catch (Exception) { return; }
                            using var reader = new StreamReader(ctx.Request.InputStream, Encoding.UTF8);
                            var up = JsonNode.Parse(reader.ReadToEnd()) as JsonObject;
                            var ok = J.Str(up?["app"]) == "NAVDECK EFB" && J.Str(up?["pdf"]).Length > 0 && !ctx.Request.Url!.Query.Contains("refuse");
                            if (ok && up is not null) lock (uploads) uploads.Add(up);
                            var answer = Encoding.UTF8.GetBytes(ok ? "{\"ok\":true,\"url\":\"https://drive.google.com/file/d/x\"}" : "{\"ok\":false,\"error\":\"not allowed\"}");
                            ctx.Response.ContentType = "application/json";
                            await ctx.Response.OutputStream.WriteAsync(answer);
                            ctx.Response.Close();
                        }
                    });
                    var pdfStub = new Func<string, Task<byte[]>>(_ => Task.FromResult(Encoding.ASCII.GetBytes("%PDF-1.7 drive journey log")));
                    using var noDrive = new ReportOutbox(store, useBuiltIn: false);
                    Check(!noDrive.DriveAvailable && !noDrive.EnqueueDrive(closedFlight), "an app built without the Google Drive link does not queue uploads");
                    using (var nas = new ReportOutbox(store, useBuiltIn: false, nasUrl: "https://upload.example.test", nasKey: "0123456789abcdefghijklmnop"))
                        Check(nas.DriveAvailable && nas.NasAvailable && nas.UploadTarget == "truenas" && !nas.ScriptAvailable, "with the TrueNAS receiver set up, journey logs go to TrueNAS");
                    using (var shortKey = new ReportOutbox(store, useBuiltIn: false, nasUrl: "https://upload.example.test", nasKey: "short"))
                        Check(!shortKey.NasAvailable, "the TrueNAS receiver is not used without a proper key");
                    using var wrongKey = new ReportOutbox(store, useBuiltIn: false, driveUrl: $"http://localhost:{drivePort}/exec?refuse=1") { PdfRenderer = pdfStub };
                    wrongKey.EnqueueDrive(closedFlight);
                    wrongKey.SendDueAsync(ignoreSchedule: true).GetAwaiter().GetResult();
                    Check(wrongKey.Pending == 0 && uploads.Count == 0, "an upload the Drive script refuses is not retried forever");
                    using var withDrive = new ReportOutbox(store, useBuiltIn: false, driveUrl: $"http://localhost:{drivePort}/exec") { PdfRenderer = pdfStub };
                    Check(withDrive.EnqueueDrive(closedFlight) && withDrive.Pending == 1, "closed flight's journey log queued for Google Drive");
                    var up1 = withDrive.SendDueAsync(ignoreSchedule: true).GetAwaiter().GetResult();
                    JsonObject? saved;
                    lock (uploads) saved = uploads.LastOrDefault();
                    var path = J.Str(saved?["path"]);
                    var pdfText = saved is null ? "" : Encoding.ASCII.GetString(Convert.FromBase64String(J.Str(saved["pdf"])));
                    Check(up1 == 1 && withDrive.Pending == 0 && pdfText.StartsWith("%PDF-1.7 drive journey log") && path.EndsWith("BAW123 EGKK-EGLL.pdf") && path.Split('/').Length == 3,
                        "journey log PDF uploaded to Google Drive as <pilot>/<year>/<date flight route>.pdf (" + path + ")");
                    var safetyProbe = new JsonObject { ["id"] = "abc123", ["number"] = "SR-2026-0007", ["typeName"] = "Bird strike", ["severity"] = "Low", ["openedAt"] = "2026-11-30T10:00:00Z",
                        ["flight"] = new JsonObject { ["flightNo"] = "BAW123", ["dep"] = "EGKK", ["arr"] = "EGLL" } };
                    Check(withDrive.EnqueueSafetyDrive(safetyProbe), "closed safety report queued for the Google Drive safety reports folder");
                    var up2 = withDrive.SendDueAsync(ignoreSchedule: true).GetAwaiter().GetResult();
                    JsonObject? safetySaved;
                    lock (uploads) safetySaved = uploads.LastOrDefault();
                    Check(up2 == 1 && J.Str(safetySaved?["folder"]) == "safety" && J.Str(safetySaved?["path"]) == "2026/SR-2026-0007 Bird strike BAW123 EGKK-EGLL.pdf",
                        "safety report uploaded to the safety reports folder (" + J.Str(safetySaved?["path"]) + ")");
                    drive.Stop();
                }
                {
                    using var liveBox = new ReportOutbox(store, useBuiltIn: false, liveWebhookUrl: $"http://localhost:{port}/api/webhooks/321/live") { PdfRenderer = _ => Task.FromResult(Array.Empty<byte>()) };
                    Check(liveBox.LiveAvailable && liveBox.EnqueueLive("landing", new JsonObject { ["flightNo"] = "BAW123", ["dep"] = "EGKK", ["arr"] = "EGLL", ["rate"] = 180, ["rating"] = "Smooth", ["runway"] = "EGLL 27R", ["time"] = "2026-12-08T10:00:00Z" }),
                        "live update queued for the live channel");
                    liveBox.SendDueAsync(ignoreSchedule: true).GetAwaiter().GetResult();
                    string lastLive;
                    lock (bodies) lastLive = bodies.LastOrDefault(b => b.Contains("/321/live")) ?? "";
                    Check(lastLive.Contains("BAW123 landed at EGLL") && lastLive.Contains("180 fpm (Smooth)") && lastLive.Contains("NAVDECK Live"), "live update posted to Discord: landed, rate and runway");
                    liveBox.EnqueueLive("order", new JsonObject { ["flightNo"] = "BAW123", ["dep"] = "EGKK", ["arr"] = "EGLL", ["orderKind"] = "dutyfree", ["seat"] = "12A", ["items"] = "1 × Pilot chronograph", ["total"] = "£249", ["time"] = "2026-12-08T10:05:00Z" });
                    liveBox.SendDueAsync(ignoreSchedule: true).GetAwaiter().GetResult();
                    lock (bodies) lastLive = bodies.LastOrDefault(b => b.Contains("/321/live")) ?? "";
                    Check(lastLive.Contains("duty-free order from seat 12A") && lastLive.Contains("Pilot chronograph") && lastLive.Contains("249"), "IFE order posted to the live channel: seat, items and total");
                }

                // safety reports: opened, completed, closed (locked), then posted to Discord
                var sr = store.OpenSafety(new JsonObject
                {
                    ["type"] = "birdstrike", ["typeName"] = "Bird strike", ["openedBy"] = "TEST",
                    ["flight"] = new JsonObject { ["flightNo"] = "BAW123", ["dep"] = "EGKK", ["arr"] = "EGLL" },
                    ["labels"] = new JsonObject { ["phase"] = "Phase of flight" }, ["required"] = new JsonArray("phase"),
                }, clock);
                var srId = J.Str(sr["id"]);
                Check(J.Str(sr["number"]).StartsWith("SR-") && J.Str(sr["status"]) == "open", "safety report opened with a number");
                var closure = new JsonObject { ["name"] = "TEST", ["outcome"] = "No further action" };
                Check(store.CloseSafety(srId, closure, clock, out _) is { } srWhy && srWhy.Contains("Phase of flight") && srWhy.Contains("severity"), "safety report cannot close with required items missing");
                store.ApplyOps("safety", new JsonArray(
                    new JsonObject { ["op"] = "set", ["path"] = new JsonArray("reports", srId, "severity"), ["value"] = "Medium" },
                    new JsonObject { ["op"] = "set", ["path"] = new JsonArray("reports", srId, "narrative"), ["value"] = "Two gulls struck the radome on the climb out." },
                    new JsonObject { ["op"] = "set", ["path"] = new JsonArray("reports", srId, "fields", "phase"), ["value"] = "Initial climb" }));
                Check(store.CloseSafety(srId, closure, clock, out var srClosed) is null && srClosed is not null, "safety report closes once complete");
                store.ApplyOps("safety", new JsonArray(new JsonObject { ["op"] = "set", ["path"] = new JsonArray("reports", srId, "narrative"), ["value"] = "changed" }));
                store.ApplyOps("safety", new JsonArray(new JsonObject { ["op"] = "del", ["path"] = new JsonArray("reports", srId) }));
                bool srLocked;
                lock (store.Gate) srLocked = J.Str(store.Safety["reports"]?[srId]?["narrative"]).StartsWith("Two gulls");
                Check(srLocked, "a closed safety report cannot be edited or deleted");
                Check(outbox.EnqueueSafety(srClosed!) && outbox.SendDueAsync(ignoreSchedule: true).GetAwaiter().GetResult() == 1, "closed safety report posted to Discord");
                lock (bodies) last = bodies.Count > 0 ? bodies[^1] : "";
                Check(last.Contains("Safety report SR-") && last.Contains("Bird strike") && last.Contains("Two gulls") && last.Contains("Initial climb"), "Discord message carries the safety report");
                Check(last.StartsWith("/api/webhooks/456/safety"), "safety reports go to their own Discord channel");
                Check(!last.Contains("\"username\""), "safety posts use the safety webhook's own name and picture");
                string journeyPath;
                lock (bodies) journeyPath = bodies.FirstOrDefault(b => b.Contains("Journey log")) ?? "";
                Check(journeyPath.StartsWith("/api/webhooks/123/token"), "journey logs go to the journey log channel");
                // aircraft faults: detection rules, then the post to the faults channel
                {
                    Check(FaultProfiles.For("Fenix A320 CFM - Fenix House", "").Name == "Fenix A320 family"
                          && FaultProfiles.For("PMDG 737-800 British Airways", "").Name == "PMDG 737"
                          && FaultProfiles.For("Airbus A320 Neo Asobo", "SimObjects\\Airplanes\\Asobo_A320_NEO").Name == "Simulator default",
                          "fault profile chosen from the loaded aircraft");
                    var fenix = FaultProfiles.For("Fenix A320", "");
                    FaultReading R(bool mc, bool fire = false, int engFail = 0) => new(fenix,
                        new Dictionary<string, bool> { ["I_MIP_MASTER_CAUTION_CAPT"] = mc, ["I_OH_FIRE_ENG1_BUTTON"] = fire }, false, false, engFail);
                    var mon = new FaultMonitor();
                    var t0 = new DateTime(2026, 11, 29, 21, 0, 0, DateTimeKind.Utc);
                    // a master caution alone (packs off for take-off, autopilot off) is not a technical fault
                    mon.Update(R(true), "f1", airborne: true, engineRunning: true, t0);
                    Check(mon.Update(R(true), "f1", true, true, t0.AddSeconds(2)).Count == 0 && mon.Update(R(true), "f1", true, true, t0.AddSeconds(4)).Count == 0,
                        "a master caution light on its own is not reported");
                    var fire1 = mon.Update(R(false, fire: true), "f1", true, true, t0.AddSeconds(6));
                    var fire2 = mon.Update(R(false, fire: true), "f1", true, true, t0.AddSeconds(8));
                    var fire3 = mon.Update(R(false, fire: true), "f1", true, true, t0.AddSeconds(10));
                    Check(fire1.Count == 0 && fire2.Count == 1 && fire2[0].Label == "Engine 1 fire" && fire2[0].Technical && fire3.Count == 0, "an engine fire is reported once it stays on, and only once");
                    mon.Update(R(false), "f1", true, true, t0.AddSeconds(12));
                    mon.Update(R(false, fire: true), "f1", true, true, t0.AddSeconds(14));
                    Check(mon.Update(R(false, fire: true), "f1", true, true, t0.AddSeconds(16)).Count == 0, "the same fault is not reported again within 10 minutes");
                    var stallMon = new FaultMonitor();
                    stallMon.Update(new FaultReading(fenix, new Dictionary<string, bool>(), true, false, 0), "f4", true, true, t0);
                    var stall = stallMon.Update(new FaultReading(fenix, new Dictionary<string, bool>(), true, false, 0), "f4", true, true, t0.AddSeconds(2));
                    Check(stall.Count == 1 && !stall[0].Technical, "a stall warning is kept for the debrief, not posted as an aircraft fault");
                    var ground = new FaultMonitor();
                    ground.Update(R(true, fire: true), "f2", airborne: false, engineRunning: true, t0);
                    var onGround = ground.Update(R(true, fire: true), "f2", false, true, t0.AddSeconds(2));
                    Check(onGround.Count == 1 && onGround[0].Label == "Engine 1 fire", "on the ground with engines running, a fire is reported");
                    var sim = new FaultMonitor();
                    sim.Update(R(false, engFail: 2), "f3", true, true, t0);
                    Check(sim.Update(R(false, engFail: 2), "f3", true, true, t0.AddSeconds(2)).Any(d => d.Label == "Engine 2 failure"), "a simulator engine failure is reported");

                    JsonObject fault;
                    lock (store.Gate) fault = store.AddFault(new JsonObject { ["key"] = "hyd1", ["label"] = "Engine 1 hydraulic pump fault", ["level"] = "fault", ["source"] = "auto", ["profile"] = "Fenix A320 family", ["phase"] = "In flight", ["altFt"] = 35000.0 }, clock);
                    Check(outbox.EnqueueFault(fault) && outbox.SendDueAsync(ignoreSchedule: true).GetAwaiter().GetResult() == 1, "aircraft fault posted to Discord");
                    lock (bodies) last = bodies.Count > 0 ? bodies[^1] : "";
                    Check(last.StartsWith("/api/webhooks/789/faults") && last.Contains("Aircraft fault: Engine 1 hydraulic pump fault") && last.Contains("35,000 ft"), "faults go to their own Discord channel with the flight details");
                    bool faultPosted;
                    lock (store.Gate) faultPosted = (store.Flight["faults"] as JsonArray)?.OfType<JsonObject>().Any(x => J.Time(x["discord"]) is not null) == true;
                    Check(faultPosted, "fault marked as posted");
                }
                using (var oneChannel = new ReportOutbox(store, $"http://localhost:{port}/api/webhooks/123/token", useBuiltIn: false))
                    Check(oneChannel.SafetyAvailable && !oneChannel.SafetySeparate, "without a safety webhook, safety reports use the journey log channel");
                using (var twoChannels = new ReportOutbox(store, $"http://localhost:{port}/api/webhooks/123/token", useBuiltIn: false, safetyWebhookUrl: $"http://localhost:{port}/api/webhooks/456/safety"))
                    Check(twoChannels.FaultsAvailable && !twoChannels.FaultsSeparate, "without a faults webhook, faults use the safety reports channel");
                bool srPosted;
                lock (store.Gate) srPosted = J.Time(store.Safety["reports"]?[srId]?["discord"]) is not null;
                Check(srPosted, "report marked as posted");
                listener.Stop();
                serving.Wait(2000);
            }

            // local server answers
            var server = new EfbServer(store, engine);
            server.StartAsync(18640).GetAwaiter().GetResult();
            using (var http = new HttpClient())
            {
                var state = http.GetStringAsync($"http://127.0.0.1:{server.Port}/api/state").GetAwaiter().GetResult();
                Check(JsonNode.Parse(state)?["flight"]?["landing"]?["runway"]?.GetValue<string>() == "27R", "local server serves the flight");
                var index = http.GetStringAsync($"http://127.0.0.1:{server.Port}/").GetAwaiter().GetResult();
                Check(index.Contains("NAVDECK EFB"), "local server serves the EFB pages");
                var id = J.Str(store.History[0]?["id"]);
                var archived = http.GetStringAsync($"http://127.0.0.1:{server.Port}/api/history/{id}").GetAwaiter().GetResult();
                Check(archived.Contains("Unstable approach"), "closed flight readable from the logbook");
            }
            server.DisposeAsync().AsTask().Wait(3000);
            store.Flush();
            Check(File.Exists(Path.Combine(dataDir, "flight.json")), "flight saved to disk");
        }
        catch (Exception ex)
        {
            ok = false;
            log.AppendLine("FAIL  unexpected error: " + ex);
        }

        log.AppendLine(ok ? "ALL CHECKS PASSED" : "SELF-TEST FAILED");
        try { File.WriteAllText(Path.Combine(outDir, "selftest.txt"), log.ToString()); } catch (Exception) { }
        return ok ? 0 : 1;
    }

    private static JsonObject Fix(string ident, string type, (double Lat, double Lon) p, double planT, double planFob) => new()
    {
        ["ident"] = ident, ["type"] = type, ["lat"] = p.Lat, ["lon"] = p.Lon, ["planT"] = planT, ["planFob"] = planFob,
    };

    private static (double Lat, double Lon) MoveBy(double lat, double lon, double bearingDeg, double meters)
    {
        var b = bearingDeg * Math.PI / 180;
        return (lat + Math.Cos(b) * meters / 111195.0, lon + Math.Sin(b) * meters / (111195.0 * Math.Cos(lat * Math.PI / 180)));
    }

    private static double Bearing(double lat1, double lon1, double lat2, double lon2)
    {
        var a = lat1 * Math.PI / 180;
        var b = lat2 * Math.PI / 180;
        var d = (lon2 - lon1) * Math.PI / 180;
        var y = Math.Sin(d) * Math.Cos(b);
        var x = Math.Cos(a) * Math.Sin(b) - Math.Sin(a) * Math.Cos(b) * Math.Cos(d);
        return (Math.Atan2(y, x) * 180 / Math.PI + 360) % 360;
    }

    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
}
