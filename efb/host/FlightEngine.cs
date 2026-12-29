using System.Text.Json.Nodes;

namespace NavdeckEfb;

// Writes what the simulator reports into the shared flight document:
// block times, fuel on board, each NavLog fix, the touchdown, go-arounds, fuel checks and fuel uplift.
internal sealed class FlightEngine
{
    private const double LbToKg = 0.45359237;
    private readonly Store _store;
    private readonly Task<RunwayDb> _db;
    private readonly FlightTracker _tracker = new();
    private readonly GoAroundDetector _goAround = new();
    private readonly ApproachMonitor _approach = new();
    private readonly FaultMonitor _faults = new();
    private readonly GsxServiceWatch _gsx = new();
    private Sample? _lastSample;
    private DateTime? _engineOnSince;

    // Receives each aircraft fault to post to Discord (set by Program to the report outbox).
    public Func<JsonObject, bool>? FaultSink { get; set; }
    public string FaultProfile => _faults.ProfileName;

    private string _flightId = "";
    private bool _resumeChecked;
    private bool _lastOnGround = true;
    private string? _fixKey;   // the fix being tracked, by identity: waypoints can be deleted or skipped (direct to)
    private double _minDist = double.MaxValue;
    private double? _nextDistNm;
    private DateTime _lastTelemetry = DateTime.MinValue;
    private double _fuelBase = double.NaN, _fuelLast = double.NaN;
    private DateTime _fuelStableSince = DateTime.MinValue;
    private JsonObject _telemetry = new() { ["connected"] = false };
    private bool _connectedLogged;
    private (double Lat, double Lon, DateTime At)? _lastPos;

    // Live flight updates (Discord): called with "pushback", "takeoff", "landing" or "gatein" and a short summary.
    public Action<string, JsonObject>? LiveSink { get; set; }

    private void Live(string ev, JsonObject f, DateTime now)
    {
        if (LiveSink is null) return;
        try
        {
            var t = f["times"] as JsonObject;
            var fu = f["fuel"] as JsonObject;
            var l = f["landing"] as JsonObject;
            string Dur(DateTime? a, DateTime? b) => a is { } x && b is { } y && y > x ? $"{(int)(y - x).TotalHours}:{(y - x).Minutes:00}" : "";
            var rate = J.Num(l?["rate"]);
            var info = new JsonObject
            {
                ["flightNo"] = J.Str(f["flightNo"]), ["callsign"] = J.Str(f["callsign"]),
                ["dep"] = J.Str(f["dep"]), ["arr"] = f["diversion"] is JsonObject dv ? J.Str(dv["to"]) : J.Str(f["arr"]),
                ["type"] = J.Str(f["type"]), ["reg"] = J.Str(f["reg"]),
                ["pic"] = (f["crew"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(c => J.Str(c["role"]) == "PIC") is { } pic ? J.Str(pic["name"]) : J.Str(_store.Settings["picName"]),
                ["time"] = J.Iso(now),
                ["std"] = J.Str(t?["std"]),
                ["pax"] = J.Num(f["load"]?["final"]?["pax"]) is { } px ? px.ToString("0") : "",
                ["eta"] = J.Num(t?["planAirMin"]) is { } air ? J.Iso(now.AddMinutes(air)) : "",
                ["rate"] = rate,
                ["rating"] = rate is null ? "" : rate < 120 ? "Butter" : rate < 250 ? "Smooth" : rate < 400 ? "Normal" : rate < 600 ? "Firm" : "Hard",
                ["runway"] = J.Str(l?["runway"]) is { Length: > 0 } rw ? $"{J.Str(l?["airport"])} {rw}".Trim() : "",
                ["flightTime"] = Dur(J.Time(t?["off"]), J.Time(t?["on"])),
                ["blockTime"] = Dur(J.Time(t?["out"]), J.Time(t?["in"])),
                ["fuelUsed"] = J.Num(fu?["out"]) is { } o && J.Num(fu?["in"]) is { } i ? $"{o - i:N0} kg" : "",
            };
            LiveSink(ev, info);
        }
        catch (Exception ex)
        {
            LogError("live update", ex);
        }
    }

    // The runway database once it has loaded (it loads in the background at start-up).
    public RunwayDb? Runways => _db.IsCompletedSuccessfully ? _db.Result : null;

    public FlightEngine(Store store, Task<RunwayDb> runwayDb)
    {
        _store = store;
        _db = runwayDb;
    }

    public Stage Stage => _tracker.Stage;
    public JsonObject Telemetry { get { lock (_store.Gate) return (JsonObject)_telemetry.DeepClone(); } }
    private RunwayDb? Db => _db.IsCompletedSuccessfully ? _db.Result : null;

    public void Disconnected()
    {
        TrackLog.Write("Simulator disconnected");
        _connectedLogged = false;
        lock (_store.Gate) _telemetry = new JsonObject { ["connected"] = false };
        _store.Broadcast(new JsonObject { ["t"] = "sim", ["d"] = new JsonObject { ["connected"] = false } });
    }

    // Why nothing is being tracked yet, for the Flight pages: "sim" (no simulator found), "fsuipc" (FSUIPC chosen but
    // not answering) or "loading" (connected, no aircraft yet). Only before the first reading of a connection.
    public void Waiting(string why)
    {
        if (_connectedLogged) return;
        lock (_store.Gate)
        {
            if (J.Bool(_telemetry["connected"], false) || J.Str(_telemetry["waiting"]) == why) return;
            _telemetry = new JsonObject { ["connected"] = false, ["waiting"] = why };
            _store.Broadcast(new JsonObject { ["t"] = "sim", ["d"] = _telemetry.DeepClone() });
        }
        TrackLog.Write($"Waiting for the simulator ({why})");
    }

    // realUtc is passed in so the self-test can run a whole flight in a moment.
    public void Feed(Sample s, DateTime realUtc, DateTime? simUtc, string aircraft)
    {
        _lastSample = s;
        if (!_connectedLogged)
        {
            _connectedLogged = true;
            TrackLog.Write($"Simulator connected: {aircraft}, on ground {s.OnGround}, {s.GroundSpeedKt:F0} kt, phase {_tracker.Stage}");
        }
        if (s.Engine1On) _engineOnSince ??= realUtc; else _engineOnSince = null;
        lock (_store.Gate)
        {
            var f = _store.Flight;
            var now = Clock(realUtc, simUtc);
            var fobKg = s.FuelLb is > 0 and <= 2_000_000 ? Math.Round(s.FuelLb * LbToKg) : (double?)null;
            var changed = false;

            // A new flight document (new plan loaded) starts the detection again.
            var id = J.Str(f["id"]);
            if (id != _flightId)
            {
                _flightId = id;
                _fixKey = null;
                _minDist = double.MaxValue;
                _fuelBase = _fuelLast = double.NaN;
                _goAround.Reset();
                _approach.Reset();
                // Always start the new flight from scratch: a phase left over from an earlier flight (abandoned in
                // the air or on the taxiway) must not carry over. The check below picks the right phase from where
                // the aircraft is and what the new flight already has recorded.
                if (_tracker.Stage != Stage.Parked) TrackLog.Write($"New flight {J.Str(f["flightNo"])} {J.Str(f["dep"])}-{J.Str(f["arr"])} loaded: phase {_tracker.Stage} from the previous flight cleared");
                else TrackLog.Write($"New flight {J.Str(f["flightNo"])} {J.Str(f["dep"])}-{J.Str(f["arr"])} loaded");
                _tracker.Reset();
                _resumeChecked = false;
                _lastPos = null;
            }

            var closed = f["closed"] is JsonObject;
            var times = Obj(f, "times");
            var fuel = Obj(f, "fuel");
            // 3.1: the simulator's crash flag during a flight (after off blocks): the aircraft is lost, a hull loss report is needed
            if (s.Crashed && !closed && f["crash"] is null && times["out"] is not null && !string.IsNullOrEmpty(J.Str(f["dep"])))
            {
                RecordCrash(f, s, now, "The simulator reported a crash");
                changed = true;
            }

            _lastOnGround = s.OnGround;
            if (!closed) Ride(f, s, now);

            // Started (or restarted) in the middle of a flight: carry on from where the flight document is.
            if (!_resumeChecked && !closed && _tracker.Stage == Stage.Parked && s.HasPosition)
            {
                _resumeChecked = true;
                var hasOut = J.Str(times["out"]).Length > 0;
                var hasOff = J.Str(times["off"]).Length > 0;
                var hasOn = J.Str(times["on"]).Length > 0;
                var hasIn = J.Str(times["in"]).Length > 0;
                var clearlyFlying = !s.OnGround && s.GroundSpeedKt > 60 &&
                                    (!double.IsFinite(s.AglFt) || s.AglFt > 100);
                if (hasOn && !hasIn && clearlyFlying)
                {
                    // A landing was recorded but the aircraft is flying (for example a touch-and-go logged
                    // by an older version): clear it and carry on with the flight.
                    ClearLanding(f, times, fuel);
                    hasOn = false;
                    _tracker.Resume(Stage.Airborne);
                    _store.Notify("Landing cleared", "A landing was recorded but the aircraft is still flying, so it was removed. The flight continues and the next landing is recorded.", "good");
                    _store.Touch("flight");
                }
                else if (hasOff && !hasOn && !s.OnGround) _tracker.Resume(Stage.Airborne);
                else if (hasOn && !hasIn && s.OnGround) _tracker.Resume(Stage.TaxiIn);
                else if (hasOut && !hasOff && s.OnGround) _tracker.Resume(Stage.TaxiOut);
                else if (!hasOff && !hasOn && clearlyFlying)
                {
                    // The flight was loaded (or the app started) after take-off: track the rest of it.
                    _tracker.Resume(Stage.Airborne);
                    _store.Notify("Tracking joined in flight", "The take-off happened before NAVDECK was tracking, so off-blocks and take-off times were not recorded. Enter them in Takeoff and times if you know them. The landing and on-blocks are recorded as normal.", "warn");
                }
                TrackLog.Write($"Start check: out {hasOut}, off {hasOff}, on {hasOn}, in {hasIn}; aircraft on ground {s.OnGround}, {s.GroundSpeedKt:F0} kt -> phase {_tracker.Stage}");
                if (_tracker.Stage != Stage.Parked)
                    _store.Notify("Flight resumed", $"Continuing the flight in the {StageName(_tracker.Stage)} phase.");
            }

            if (!closed)
            {
                if (_tracker.Stage == Stage.Parked && J.Str(f["type"]).Length == 0 && aircraft.Length > 0 && J.Str(f["aircraftTitle"]) != aircraft)
                {
                    f["aircraftTitle"] = aircraft;
                    changed = true;
                }
                if (_tracker.Stage == Stage.Parked && J.Str(f["dep"]).Length == 0 && s.HasPosition && Db?.NearestAirport(s.Lat, s.Lon) is { } here)
                {
                    f["dep"] = here;
                    changed = true;
                }

                // The aircraft was moved (a new flight loaded in the simulator, or placed somewhere else) before take-off:
                // forget a pushback seen so far and wait for the real one.
                if (s.HasPosition)
                {
                    if (_lastPos is { } lp && Nm(lp.Lat, lp.Lon, s.Lat, s.Lon) > 5 && (realUtc - lp.At).TotalSeconds < 30 &&
                        _tracker.Stage is Stage.Parked or Stage.TaxiOut && J.Str(times["off"]).Length == 0)
                    {
                        var hadOut = J.Str(times["out"]).Length > 0;
                        _tracker.Reset();
                        if (hadOut)
                        {
                            times.Remove("out");
                            fuel.Remove("out");
                            _store.Notify("Aircraft moved", "The aircraft was moved to a new position before take-off, so the off-blocks time was cleared. It is recorded again at pushback.", "warn");
                            changed = true;
                        }
                        TrackLog.Write($"Aircraft moved {Nm(lp.Lat, lp.Lon, s.Lat, s.Lon):F0} nm before take-off: waiting for pushback again" + (hadOut ? " (off-blocks time cleared)" : ""));
                    }
                    _lastPos = (s.Lat, s.Lon, realUtc);
                }

                // boarding opens by itself when the aircraft is seen parked at the gate with a flight loaded
                if (_tracker.Stage == Stage.Parked && s.OnGround && J.Str(times["boardOpen"]).Length == 0 && J.Str(times["out"]).Length == 0 && J.Str(f["dep"]).Length > 0)
                {
                    times["boardOpen"] = J.Iso(now);
                    _store.Notify("Boarding open", $"{now:HH:mm}z recorded automatically.", "good");
                    changed = true;
                }

                var before = _tracker.Stage;
                var ev = _tracker.Update(s, now, realUtc);
                if (ev is not null || _tracker.Stage != before)
                    TrackLog.Write($"{ev?.Type ?? "phase"}: {before} -> {_tracker.Stage}; on ground {s.OnGround}, {s.GroundSpeedKt:F0} kt, {s.AltFt:F0} ft, rate {_tracker.LandingRate?.ToString() ?? "-"}");
                if (ev?.Type == "landing" && _tracker.TouchdownNote is { } tdNote) TrackLog.Write("touchdown: " + tdNote);
                switch (ev?.Type)
                {
                    case "gateout":
                        SetIfEmpty(times, "boardClose", J.Iso(now));    // doors closed: the first movement ends boarding
                        SetIfEmpty(times, "out", J.Iso(now));
                        SetIfEmpty(fuel, "out", fobKg);
                        _store.Notify("Off blocks", $"{now:HH:mm}z recorded automatically. Boarding closed.", "good");
                        Safe("load sheet at pushback", () => Paperwork.SignAtPushback(_store, f, now));
                        Live("pushback", f, now);
                        changed = true;
                        break;
                    case "takeoff":
                        SetIfEmpty(times, "off", J.Iso(now));
                        SetIfEmpty(fuel, "off", fobKg);
                        _store.Notify("Airborne", $"Take-off {now:HH:mm}z recorded automatically.", "good");
                        Live("takeoff", f, now);
                        changed = true;
                        break;
                    case "landing":
                        SetIfEmpty(times, "on", J.Iso(_tracker.TouchdownTime ?? now));    // the landing time first, whatever happens next
                        SetIfEmpty(fuel, "on", fobKg);
                        Safe("landing details", () => Landing(f, times, fuel, s, _tracker.TouchdownTime ?? now, fobKg));
                        Live("landing", f, _tracker.TouchdownTime ?? now);
                        changed = true;
                        break;
                    case "touchandgo":
                        TouchAndGo(f, now, "Touch-and-go detected. The flight continues; enter a reason before closing.");
                        changed = true;
                        break;
                    case "relaunch":
                        ClearLanding(f, times, fuel);
                        TouchAndGo(f, now, "Airborne again after touching down. The landing was cleared and the flight continues.");
                        changed = true;
                        break;
                    case "gatein":
                        SetIfEmpty(times, "in", J.Iso(now));
                        SetIfEmpty(fuel, "in", fobKg);
                        // landed somewhere other than the planned destination: the diversion is logged by itself
                        var plannedArr = J.Str(f["arr"]);
                        var landedAt = J.Str((f["landing"] as JsonObject)?["airport"]);
                        if (landedAt.Length == 0 && s.HasPosition) landedAt = Db?.NearestAirport(s.Lat, s.Lon) ?? "";
                        if (f["diversion"] is null && plannedArr.Length > 0 && landedAt.Length > 0 && !string.Equals(landedAt, plannedArr, StringComparison.OrdinalIgnoreCase))
                        {
                            f["diversion"] = new JsonObject
                            {
                                ["to"] = landedAt, ["from"] = plannedArr, ["time"] = J.Iso(now),
                                ["reason"] = $"Landed at {landedAt} instead of {plannedArr}. Logged automatically.",
                                ["fob"] = fobKg.HasValue ? JsonValue.Create(fobKg.Value) : null, ["automatic"] = true,
                            };
                            _store.Notify("Diversion logged", $"The aircraft landed at {landedAt}, not {plannedArr}. The diversion is logged; complete its report before closing.", "warn");
                        }
                        if (J.Str(f["arr"]).Length == 0)
                        {
                            var airport = J.Str((f["landing"] as JsonObject)?["airport"]);
                            if (airport.Length == 0 && s.HasPosition) airport = Db?.NearestAirport(s.Lat, s.Lon) ?? "";
                            if (airport.Length > 0) f["arr"] = airport;
                        }
                        _store.Notify("On blocks", $"{now:HH:mm}z. The flight is ready to sign and close.", "good");
                        if (J.Bool(_store.Settings["autoCharges"], true)) Safe("airport charges", () => AddAirportCharges(_store, f, now));
                        Live("gatein", f, now);
                        changed = true;
                        break;
                }

                // parked at the gate with the engines shut down: time to sign and close the journey log
                if (J.Str(times["in"]).Length > 0 && !s.Engine1On && s.OnGround && f["parked"] is null && f["closed"] is null)
                {
                    f["parked"] = J.Iso(now);
                    _store.Notify("Parked, engines shut down", "Sign and close the journey log to finish the flight.", "good");
                    changed = true;
                }

                if (_tracker.Stage == Stage.Airborne && s.HasPosition)
                    changed |= Safe("waypoints and fuel checks", () => Airborne(f, fuel, s, now, fobKg));
                else if (_tracker.Stage == Stage.Parked && s.OnGround && fobKg is { } kg)
                    changed |= Safe("refuelling", () => Refuelling(f, fuel, s, now, kg));
            }

            if (changed) _store.Touch("flight");

            if ((realUtc - _lastTelemetry).TotalMilliseconds >= 450 || changed)
            {
                _lastTelemetry = realUtc;
                _telemetry = new JsonObject
                {
                    ["connected"] = true,
                    ["hasPosition"] = s.HasPosition,
                    ["stage"] = (int)_tracker.Stage,
                    ["lat"] = Math.Round(s.Lat, 5),
                    ["lon"] = Math.Round(s.Lon, 5),
                    ["altFt"] = Math.Round(s.AltFt),
                    ["gsKt"] = Math.Round(s.GroundSpeedKt),
                    ["link"] = SimPoller.Connection,
                    ["hdg"] = Math.Round(s.HeadingDeg),
                    ["iasKt"] = double.IsFinite(s.IasKt) ? Math.Round(s.IasKt) : null,
                    ["mach"] = double.IsFinite(s.Mach) ? Math.Round(s.Mach, 3) : null,
                    ["oatC"] = double.IsFinite(s.OatC) ? Math.Round(s.OatC, 1) : null,
                    ["windDir"] = double.IsFinite(s.WindDirDeg) ? Math.Round(s.WindDirDeg) : null,
                    ["windKt"] = double.IsFinite(s.WindKt) ? Math.Round(s.WindKt) : null,
                    ["pitch"] = double.IsFinite(s.PitchDeg) ? Math.Round(s.PitchDeg, 1) : null,
                    ["bank"] = double.IsFinite(s.BankDeg) ? Math.Round(s.BankDeg, 1) : null,
                    ["vsFpm"] = double.IsFinite(s.VerticalSpeedFpm) ? Math.Round(s.VerticalSpeedFpm) : 0,
                    ["fobKg"] = fobKg ?? 0,
                    ["onGround"] = s.OnGround,
                    ["simUtc"] = simUtc is { } st ? J.Iso(st) : null,
                    ["aircraft"] = aircraft,
                    ["nextDistNm"] = _nextDistNm is { } nd ? Math.Round(nd, 1) : null,
                    ["gearDown"] = s.GearDown,
                    ["parkingBrake"] = s.ParkingBrake,
                    ["gForce"] = double.IsFinite(s.GForce) ? Math.Round(s.GForce, 2) : null,
                    ["aglFt"] = double.IsFinite(s.AglFt) ? Math.Round(s.AglFt) : null,
                    ["deck"] = s.Deck is { } dk ? new JsonObject
                    {
                        ["n1"] = new JsonArray(Fin(dk.N1Left, 1), Fin(dk.N1Right, 1)),
                        ["flapsIndex"] = Fin(dk.FlapsIndex, 0), ["flapsPct"] = Fin(dk.FlapsPercent, 0), ["spoilersPct"] = Fin(dk.SpoilersPercent, 0),
                        ["beacon"] = dk.Beacon, ["nav"] = dk.Nav, ["strobe"] = dk.Strobe, ["landing"] = dk.Landing, ["taxi"] = dk.Taxi,
                        ["baroHpa"] = Fin(dk.BaroMb, 0), ["autopilot"] = dk.Autopilot,
                    } : null,
                    ["faultProfile"] = _faults.ProfileName,
                };
                _store.Broadcast(new JsonObject { ["t"] = "sim", ["d"] = _telemetry.DeepClone() });
            }
        }
    }

    private static double? Fin(double v, int digits) => double.IsFinite(v) ? Math.Round(v, digits) : null;

    private void TouchAndGo(JsonObject f, DateTime now, string message)
    {
        _goAround.Reset();     // the climb-out must not also count as a separate go-around
        _approach.Restart();
        Arr(f, "goArounds").Add(new JsonObject
        {
            ["time"] = J.Iso(now), ["raFt"] = 0.0, ["kind"] = "touch-and-go", ["reason"] = "", ["remark"] = "",
        });
        _store.Notify("Touch-and-go", message + " A safety report is required before the flight can be closed.", "warn");
    }

    private static void ClearLanding(JsonObject f, JsonObject times, JsonObject fuel)
    {
        times.Remove("on");
        times.Remove("in");
        fuel.Remove("on");
        fuel.Remove("in");
        f.Remove("landing");
        f.Remove("approach");
        if (f["navlog"] is JsonArray nav && nav.Count > 0 && nav[^1] is JsonObject last &&
            J.Str(last["type"]) == "apt" && J.Bool(last["auto"], false))
        {
            last.Remove("ata");
            last.Remove("fob");
            last.Remove("alt");
            last.Remove("auto");
        }
    }

    // "Undo landing" from the Landing tab: the recorded landing was wrong, so the flight continues.
    public string? UndoLanding()
    {
        lock (_store.Gate)
        {
            var f = _store.Flight;
            if (f["closed"] is JsonObject) return "The flight is already closed.";
            if (f["landing"] is null && J.Str(f["times"]?["on"]).Length == 0) return "No landing has been recorded.";
            ClearLanding(f, Obj(f, "times"), Obj(f, "fuel"));
            _tracker.Resume(_lastOnGround ? Stage.TaxiOut : Stage.Airborne);
            _store.Touch("flight");
            _store.Notify("Landing removed", _lastOnGround
                ? "The next take-off and landing will be recorded again."
                : "The flight continues; the next landing will be recorded.", "good");
            return null;
        }
    }

    private static string StageName(Stage s) => s switch
    {
        Stage.TaxiOut => "taxi out",
        Stage.Airborne => "airborne",
        Stage.TaxiIn => "taxi in",
        _ => s.ToString().ToLowerInvariant(),
    };

    // Real time, or the simulator's clock when it is clearly different (or always, if chosen in Settings).
    private DateTime Clock(DateTime realUtc, DateTime? simUtc)
    {
        var mode = J.Str(_store.Settings["clock"]);
        if (mode == "real" || simUtc is not { } sim) return realUtc;
        return mode == "sim" || Math.Abs((sim - realUtc).TotalSeconds) > 120 ? sim : realUtc;
    }

    // Runs an optional part of the tracking. If it fails, the error is logged and shown once, and the rest of the
    // tracking (block times, take-off, landing) carries on.
    private readonly HashSet<string> _failed = new();
    private bool Safe(string what, Func<bool> work)
    {
        try { return work(); }
        catch (Exception ex)
        {
            TrackLog.Write($"ERROR in {what}: {ex.GetType().Name}: {ex.Message}{Environment.NewLine}{ex.StackTrace}");
            if (_failed.Add(what))
                _store.Notify("Tracking problem", $"Something went wrong with the {what}. Times and landing are still recorded. Details are in Settings > Tracking log.", "warn");
            return false;
        }
    }
    private void Safe(string what, Action work) => Safe(what, () => { work(); return false; });

    // Logged at most once a minute per error, so an error on every sample cannot flood the log.
    private readonly Dictionary<string, DateTime> _lastError = new();
    public void LogError(string where, Exception ex)
    {
        var key = where + ex.GetType().Name + ex.Message;
        lock (_lastError)
        {
            if (_lastError.TryGetValue(key, out var last) && (DateTime.UtcNow - last).TotalSeconds < 60) return;
            _lastError[key] = DateTime.UtcNow;
        }
        TrackLog.Write($"ERROR in {where}: {ex.GetType().Name}: {ex.Message}{Environment.NewLine}{ex.StackTrace}");
        if (_failed.Add("link:" + key))
            _store.Notify("Tracking problem", "NAVDECK could not read the flight from the simulator. Details are in Settings > Tracking log.", "warn");
    }

    // The pilot corrects the phase by hand (Flight page > Now > tracking). Times already recorded are kept.
    public string? SetPhase(string phase)
    {
        var stage = phase switch
        {
            "parked" => Stage.Parked,
            "taxiout" => Stage.TaxiOut,
            "airborne" => Stage.Airborne,
            "taxiin" => Stage.TaxiIn,
            _ => (Stage?)null,
        };
        if (stage is null) return "Unknown phase.";
        lock (_store.Gate)
        {
            if (_store.Flight["closed"] is JsonObject) return "The flight is already closed.";
            var from = _tracker.Stage;
            if (stage == Stage.Parked) _tracker.Reset(); else _tracker.Resume(stage.Value);
            _resumeChecked = true;
            TrackLog.Write($"Phase set by the pilot: {from} -> {_tracker.Stage}");
            _store.Notify("Tracking phase changed", $"NAVDECK is now tracking the flight as {StageName(_tracker.Stage)}.", "good");
            _telemetry["stage"] = (int)_tracker.Stage;
        }
        _store.Broadcast(new JsonObject { ["t"] = "sim", ["d"] = Telemetry });
        return null;
    }

    private static JsonObject Obj(JsonObject parent, string key)
    {
        if (parent[key] is JsonObject o) return o;
        var created = new JsonObject();
        parent[key] = created;
        return created;
    }

    private static JsonArray Arr(JsonObject parent, string key)
    {
        if (parent[key] is JsonArray a) return a;
        var created = new JsonArray();
        parent[key] = created;
        return created;
    }

    private static void SetIfEmpty(JsonObject obj, string key, string value)
    {
        if (J.Str(obj[key]).Length == 0) obj[key] = value;
    }

    private static void SetIfEmpty(JsonObject obj, string key, double? value)
    {
        if (value is { } v && J.Num(obj[key]) is null) obj[key] = v;
    }

    // ---------------------------------------------------------------- aircraft faults

    // Called every couple of seconds with the aircraft's warning lights. New faults are added to the flight,
    // shown in the EFB and posted to the faults Discord channel.
    public void FaultsUpdate(FaultReading reading, DateTime realUtc, DateTime? simUtc, string aircraft)
    {
        lock (_store.Gate)
        {
            var f = _store.Flight;
            if (f["closed"] is not null) return;
            var now = Clock(realUtc, simUtc);
            var airborne = _tracker.Stage == Stage.Airborne;
            // engines settled: a minute after start, so start-up cautions are not reported
            var running = _engineOnSince is { } on && realUtc - on > TimeSpan.FromSeconds(60);
            var fresh = _faults.Update(reading, J.Str(f["id"]), airborne, running, now);
            if (fresh.Count == 0) return;
            foreach (var d in fresh)
            {
                if (!d.Technical)
                {
                    // a stall or overspeed warning: counted with the flight for the debrief, not posted as a fault
                    var ride = Obj(f, "ride");
                    var k = d.Key == "stall" ? "stallWarnings" : "overspeeds";
                    ride[k] = (J.Num(ride[k]) ?? 0) + 1;
                    _store.Touch("flight");
                    continue;
                }
                var item = _store.AddFault(new JsonObject
                {
                    ["key"] = d.Key,
                    ["label"] = d.Label,
                    ["level"] = d.Level.ToString().ToLowerInvariant(),
                    ["source"] = "auto",
                    ["profile"] = reading.Profile.Name,
                    ["aircraft"] = aircraft,
                    ["phase"] = PhaseName(),
                    ["altFt"] = _lastSample is { } s ? Math.Round(s.AltFt / 10) * 10 : null,
                }, now);
                _store.Notify(d.Label, "Reported to the NAVDECK faults channel.", d.Level == FaultLevel.Caution ? "warn" : "bad");
                _store.MarkFault(J.Str(item["id"]), FaultSink?.Invoke(item) == true ? "sending" : "off");
            }
        }
    }

    // Called every couple of seconds with GSX's service states: completed services get a receipt.
    public void GsxUpdate(IReadOnlyDictionary<string, double> states, DateTime realUtc, DateTime? simUtc)
    {
        var done = _gsx.Update(states);
        if (done.Count == 0) return;
        lock (_store.Gate)
        {
            var f = _store.Flight;
            if (f["closed"] is not null || !J.Bool(_store.Settings["autoCharges"], true)) return;
            var now = Clock(realUtc, simUtc);
            foreach (var service in done)
                if (GroundCharges.ServiceReceipt(service, f, _store.Settings, now) is { } receipt)
                {
                    Arr(Obj(f, "gsx"), "receipts").Add(receipt);
                    _store.Notify($"{service} receipt saved", $"{J.Str(receipt["text"])}: {J.Num(receipt["amount"]):N2} {J.Str(receipt["currency"])}.", "good");
                }
            _store.Touch("flight");
        }
    }

    // Landing fee, passenger charges, ground handling and navigation charges, once per flight. Call inside lock (Gate).
    public static bool AddAirportCharges(Store store, JsonObject f, DateTime now)
    {
        var gsx = Obj(f, "gsx");
        if (J.Bool(gsx["airportCharges"], false)) return false;
        var list = GroundCharges.AirportCharges(f, store.Settings, now);
        if (list.Count == 0) return false;
        foreach (var r in list) Arr(gsx, "receipts").Add(r);
        gsx["airportCharges"] = true;
        var total = list.Sum(r => J.Num(r["amount"]) ?? 0);
        store.Notify("Airport charges added", $"{list.Count} receipts, {total:N2} {J.Str(list[0]["currency"])}. See GSX > Receipts.", "good");
        return true;
    }

    public string PhaseName() => _tracker.Stage switch
    {
        Stage.Airborne => "In flight",
        Stage.TaxiIn => "Taxi in",
        Stage.TaxiOut => "Taxi out",
        _ => "On the ground",
    };

    // ---------------------------------------------------------------- airborne: fixes, go-arounds, fuel checks

    // The route actually flown, for the journey log map: a point every minute or every 10 nm, at most about 1,500
    // points (when full, every other point is dropped, so a long flight keeps its whole shape).
    private DateTime _lastTrackAt;
    private bool RecordTrack(JsonObject f, Sample s, DateTime now)
    {
        var track = Arr(f, "track");
        var last = track.Count > 0 ? track[^1] as JsonArray : null;
        var far = last is null || Nm(J.Num(last[0]) ?? s.Lat, J.Num(last[1]) ?? s.Lon, s.Lat, s.Lon) >= 10;
        if (!far && (now - _lastTrackAt).TotalSeconds < 60 && _lastTrackAt <= now) return false;
        _lastTrackAt = now;
        track.Add(new JsonArray(Math.Round(s.Lat, 4), Math.Round(s.Lon, 4), Math.Round(s.AltFt / 10) * 10));
        if (track.Count > 1500)
            for (var i = track.Count - 2; i > 0; i -= 2) track.RemoveAt(i);
        return true;
    }

    private bool Airborne(JsonObject f, JsonObject fuel, Sample s, DateTime now, double? fobKg)
    {
        var changed = false;

        if (_goAround.Update(s, now, airborne: true) is { } ga)
        {
            Arr(f, "goArounds").Add(new JsonObject { ["time"] = J.Iso(now), ["raFt"] = ga.RadioAltFt, ["reason"] = "", ["remark"] = "" });
            _approach.Restart();
            _store.Notify("Go-around detected", "Enter the reason and complete a safety report before the flight can be signed and closed.", "warn");
            changed = true;
        }

        _approach.Add(s, now);
        changed |= PassFix(f, s, now, fobKg);
        changed |= RecordTrack(f, s, now);

        // automatic fuel check every 30 or 60 minutes
        var settings = _store.Settings;
        if (J.Bool(settings["fuelCheckOn"], true) && fobKg is { } kg && J.Time(f["times"]?["off"]) is { } off)
        {
            var interval = J.Num(settings["fuelCheckMin"]) is { } m && m >= 5 ? m : 30;
            var last = J.Time(f["lastFuelCheck"]) ?? off;
            if ((now - last).TotalMinutes >= interval)
            {
                var plan = PlannedFob(f, fuel, off, now);
                Arr(f, "fuelChecks").Add(new JsonObject { ["time"] = J.Iso(now), ["fob"] = kg, ["plan"] = plan, ["auto"] = true });
                f["lastFuelCheck"] = J.Iso(now);
                var diff = plan is { } p ? kg - p : (double?)null;
                _store.Notify("Fuel check recorded", $"FOB {kg:N0} kg" + (diff is { } d ? $", {Math.Abs(d):N0} kg {(d >= 0 ? "above" : "below")} plan." : "."), diff < 0 ? "warn" : "info");
                changed = true;
            }
        }
        return changed;
    }

    // The next fix is passed when overhead, when the distance starts growing again, or when already beyond it.
    private bool PassFix(JsonObject f, Sample s, DateTime now, double? fobKg)
    {
        if (f["navlog"] is not JsonArray nav || nav.Count == 0) { _nextDistNm = null; return false; }

        var index = -1;
        for (var i = 0; i < nav.Count; i++)
        {
            if (nav[i] is not JsonObject x || J.Str(x["ata"]).Length > 0) continue;
            if (J.Num(x["lat"]) is null || J.Num(x["lon"]) is null) continue;
            index = i;
            break;
        }
        if (index < 0) { _nextDistNm = null; return false; }
        var fix = (JsonObject)nav[index]!;
        double lat = J.Num(fix["lat"])!.Value, lon = J.Num(fix["lon"])!.Value;
        var key = $"{J.Str(fix["ident"])}|{lat:F4}|{lon:F4}";
        if (key != _fixKey)
        {
            _fixKey = key;
            _minDist = double.MaxValue;
        }
        var d = Nm(s.Lat, s.Lon, lat, lon);
        _nextDistNm = d;
        _minDist = Math.Min(_minDist, d);

        // The arrival airport is "passed" at touchdown, not when flying overhead.
        if (J.Str(fix["type"]) == "apt" && index == nav.Count - 1) return false;

        var beyond = false;
        for (var j = index + 1; j < nav.Count; j++)
        {
            if (nav[j] is JsonObject after && J.Num(after["lat"]) is { } aLat && J.Num(after["lon"]) is { } aLon)
            {
                beyond = Nm(s.Lat, s.Lon, aLat, aLon) < Nm(lat, lon, aLat, aLon);
                break;
            }
        }
        if (!(d < 2 || (_minDist < 10 && d > _minDist + 0.5) || beyond)) return false;

        fix["ata"] = J.Iso(now);
        if (fobKg is { } kg) fix["fob"] = kg;
        fix["alt"] = Math.Round(s.AltFt);
        fix["auto"] = true;
        _minDist = double.MaxValue;

        var note = "";
        if (fobKg is { } actual && J.Num(fix["planFob"]) is { } plan)
        {
            var diff = actual - plan;
            note = $" FOB {actual:N0} kg, {Math.Abs(diff):N0} kg {(diff >= 0 ? "above" : "below")} plan.";
        }
        _store.Notify("Passed " + J.Str(fix["ident"]), $"{now:HH:mm}z." + note);
        return true;
    }

    private static double? PlannedFob(JsonObject f, JsonObject fuel, DateTime off, DateTime now)
    {
        var t = (now - off).TotalSeconds;
        var points = new List<(double T, double Fob)>();
        if (J.Num(fuel["planTakeoff"]) is { } start) points.Add((0, start));
        if (f["navlog"] is JsonArray nav)
            foreach (var n in nav)
                if (n is JsonObject x && J.Num(x["planT"]) is { } pt && J.Num(x["planFob"]) is { } pf) points.Add((pt, pf));
        if (points.Count < 2) return null;
        for (var i = 1; i < points.Count; i++)
        {
            if (t > points[i].T) continue;
            var (a, b) = (points[i - 1], points[i]);
            var k = b.T == a.T ? 0 : Math.Max(0, (t - a.T) / (b.T - a.T));
            return Math.Round(a.Fob + (b.Fob - a.Fob) * k);
        }
        return points[^1].Fob;
    }

    // ---------------------------------------------------------------- landing

    // What the passengers feel, recorded for their satisfaction score: the take-off, turns,
    // bumps (G force) and steep climbs or descents. Kept as the worst value of each in f.ride.
    private DateTime? _airborneSince;
    private void Ride(JsonObject f, Sample s, DateTime now)
    {
        var stage = _tracker.Stage;
        if (stage == Stage.Parked || stage == Stage.Arrived) { _airborneSince = null; return; }
        var r = Obj(f, "ride");
        void Max(string k, double v) { if (double.IsFinite(v) && (J.Num(r[k]) is not { } old || v > old)) r[k] = Math.Round(v, 2); }
        void Min(string k, double v) { if (double.IsFinite(v) && (J.Num(r[k]) is not { } old || v < old)) r[k] = Math.Round(v, 2); }
        if (s.OnGround)
        {
            _airborneSince = null;     // taxi speed is not scored: a take-off roll looked like fast taxiing
            return;
        }
        _airborneSince ??= now;
        var agl = s.AglFt;
        var sinceOff = (now - _airborneSince.Value).TotalSeconds;
        if (sinceOff < 120 && agl < 3000) { Max("takeoffPitch", s.PitchDeg); Max("takeoffBank", Math.Abs(s.BankDeg)); }
        if (agl > 400) Max("bank", Math.Abs(s.BankDeg));
        if (agl > 400) { Max("gMax", s.GForce); Min("gMin", s.GForce); }
        if (agl > 1000) Max("descentFpm", -s.VerticalSpeedFpm);
    }

    public const double CrashRateFpm = 700;     // a touchdown this hard writes the aircraft off

    private void RecordCrash(JsonObject f, Sample s, DateTime now, string reason)
    {
        f["crash"] = new JsonObject
        {
            ["time"] = J.Iso(now),
            ["reason"] = reason,
            ["lat"] = s.HasPosition ? Math.Round(s.Lat, 5) : null,
            ["lon"] = s.HasPosition ? Math.Round(s.Lon, 5) : null,
            ["altFt"] = Math.Round(s.AltFt),
        };
        TrackLog.Write($"Crash: {reason}");
        _store.Notify("Aircraft lost", $"{reason}. The aircraft is written off: 100,000,000 comes off the company balance when the flight is closed.", "bad");
    }

    // Distance on the ground between two positions, in feet.
    private static double GroundDistanceFt(double lat1, double lon1, double lat2, double lon2)
    {
        const double earthRadiusM = 6371008.8;
        double p1 = lat1 * Math.PI / 180, p2 = lat2 * Math.PI / 180;
        double dp = p2 - p1, dl = (lon2 - lon1) * Math.PI / 180;
        double a = Math.Sin(dp / 2) * Math.Sin(dp / 2) + Math.Cos(p1) * Math.Cos(p2) * Math.Sin(dl / 2) * Math.Sin(dl / 2);
        return 2 * earthRadiusM * Math.Asin(Math.Min(1, Math.Sqrt(a))) * 3.28084;
    }

    private void Landing(JsonObject f, JsonObject times, JsonObject fuel, Sample s, DateTime now, double? fobKg)
    {
        SetIfEmpty(times, "on", J.Iso(now));
        SetIfEmpty(fuel, "on", fobKg);

        var landing = new JsonObject
        {
            ["rate"] = _tracker.LandingRate,
            ["gsKt"] = _tracker.TouchdownGroundSpeedKt is { } gs ? Math.Round(gs) : null,
            ["iasKt"] = _tracker.TouchdownIasKt is { } ias ? Math.Round(ias) : null,
            ["pitch"] = _tracker.TouchdownPitchDeg is { } pitch ? Math.Round(pitch, 1) : null,
            ["peakG"] = _tracker.TouchdownPeakG is { } peakG ? Math.Round(peakG, 2) : null,
            ["flareFt"] = _tracker.TouchdownFlareFt is { } flareFt ? Math.Round(flareFt) : null,
            ["bank"] = _tracker.TouchdownBankDeg is { } bank ? Math.Round(bank, 1) : null,
            ["windDir"] = _tracker.TouchdownWindDeg is { } wd ? Math.Round(wd) : null,
            ["windKt"] = _tracker.TouchdownWindKt is { } wk ? Math.Round(wk) : null,
            ["lat"] = _tracker.TouchdownLat,
            ["lon"] = _tracker.TouchdownLon,
        };
        if (_tracker.TouchdownLat is { } la && _tracker.TouchdownLon is { } lo &&
            Db?.Find(la, lo, _tracker.ApproachTrackDeg ?? s.HeadingDeg) is { } m)
        {
            landing["runway"] = m.Runway;
            landing["airport"] = m.Airport;
            landing["distFt"] = Math.Round(m.DistanceFromThresholdFt);
            landing["offsetFt"] = Math.Round(m.OffsetFromCentrelineFt, 1);
            landing["lengthFt"] = Math.Round(m.LengthFt);
            landing["widthFt"] = Math.Round(m.WidthFt);
        }
        if (_tracker.LandingRate is { } lr && lr >= CrashRateFpm && f["crash"] is null) RecordCrash(f, s, now, $"Touchdown at {lr:0} fpm destroyed the aircraft");
        if (_tracker.TouchdownLat is { } rla && _tracker.TouchdownLon is { } rlo && _tracker.RolloutEndLat is { } rea && _tracker.RolloutEndLon is { } reo)
            landing["rolloutFt"] = Math.Round(GroundDistanceFt(rla, rlo, rea, reo));
        f["landing"] = landing;
        if (_tracker.TouchdownLat is { } tla && _tracker.TouchdownLon is { } tlo && _approach.Analyse(tla, tlo) is { } appr)
        {
            appr["time"] = J.Iso(now);
            f["approach"] = appr;
            TrackLog.Write($"Approach: {(J.Bool(appr["stable"], true) ? "stable" : "unstable")}, score {J.Num(appr["score"])}, Vapp {J.Num(appr["vapp"])?.ToString() ?? "-"} kt");
        }
        _approach.Reset();

        // the arrival airport at the end of the NavLog gets the landing time and fuel
        if (f["navlog"] is JsonArray nav && nav.Count > 0 && nav[^1] is JsonObject last &&
            J.Str(last["type"]) == "apt" && J.Str(last["ata"]).Length == 0)
        {
            last["ata"] = J.Iso(now);
            if (fobKg is { } kg) last["fob"] = kg;
            last["alt"] = Math.Round(s.AltFt);
            last["auto"] = true;
        }
        _nextDistNm = null;

        var where = J.Str(landing["runway"]).Length > 0 ? $" on runway {J.Str(landing["runway"])} {J.Str(landing["airport"])}" : "";
        _store.Notify("Landed", $"{_tracker.LandingRate} fpm{where}.", "good");
        if (_tracker.LandingRate is { } r && r >= _store.HardLandingFpm)
            _store.Notify("Hard landing: safety report required", $"Landing rate {r:0} fpm. File a hard landing report in Safety before closing the flight.", "bad");
        if (fobKg is { } low && _store.LowFuelLimit(f) is { } limit && low < limit.Kg)
            _store.Notify("Low fuel: safety report required", $"Landed with {low:N0} kg, below {limit.Text}. File a fuel event report in Safety before closing the flight.", "bad");
    }

    // ---------------------------------------------------------------- fuel uplift while parked

    private bool Refuelling(JsonObject f, JsonObject fuel, Sample s, DateTime now, double kg)
    {
        if (s.GroundSpeedKt > 1) { _fuelBase = _fuelLast = kg; return false; }
        if (double.IsNaN(_fuelBase)) { _fuelBase = _fuelLast = kg; _fuelStableSince = now; return false; }

        if (Math.Abs(kg - _fuelLast) > 5)
        {
            _fuelLast = kg;
            _fuelStableSince = now;
            if (kg < _fuelBase) _fuelBase = kg;      // defuelling or a new, lower starting point
            return false;
        }
        var uplift = kg - _fuelBase;
        if (uplift < 100 || (now - _fuelStableSince).TotalSeconds < 45) return false;

        _fuelBase = kg;
        fuel["uplift"] = (J.Num(fuel["uplift"]) ?? 0) + uplift;
        var settings = _store.Settings;
        var price = J.Num(settings["fuelPrice"]) ?? 0.95;
        var currency = J.Str(settings["currency"]) is { Length: > 0 } c ? c : "EUR";
        var density = J.Num(settings["fuelDensity"]) is { } dn && dn > 0.5 ? dn : 0.8;
        var gsx = Obj(f, "gsx");
        Arr(gsx, "receipts").Add(new JsonObject
        {
            ["id"] = Guid.NewGuid().ToString("N")[..10],
            ["time"] = J.Iso(now),
            ["type"] = "Fuel",
            ["text"] = $"{uplift:N0} kg Jet A-1 uplift ({uplift / density:N0} l)",
            ["amount"] = Math.Round(uplift * price, 2),
            ["currency"] = currency,
            ["auto"] = true,
        });
        _store.Notify("Fuel receipt saved", $"Uplift {uplift:N0} kg, {uplift * price:N2} {currency}.", "good");
        return true;
    }

    public static double Nm(double lat1, double lon1, double lat2, double lon2)
    {
        static double R(double x) => x * Math.PI / 180;
        var h = Math.Pow(Math.Sin(R(lat2 - lat1) / 2), 2) +
                Math.Cos(R(lat1)) * Math.Cos(R(lat2)) * Math.Pow(Math.Sin(R(lon2 - lon1) / 2), 2);
        return 2 * 3440.065 * Math.Asin(Math.Sqrt(h));
    }
}
