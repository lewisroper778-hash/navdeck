namespace NavdeckEfb;

// Aircraft fault monitoring.
//
// The default simulator reports a few faults itself (engine failure, stall and overspeed warnings, and the
// generic master warning / caution lights that Asobo aircraft use). Study-level add-ons keep their ECAM/EICAS
// inside the add-on, but most of them expose their warning lights as local variables (L:vars), which FSUIPC7
// can read through its WASM module. Each profile below lists the lights worth reporting for one add-on.
// Light names come from the community BetterBravoLights project (MIT licence, github.com/RoystonS/BetterBravoLights).
//
// Only technical failures are reported: fires, engine failures, and the FAULT lights of hydraulic pumps, generators
// and packs. The master warning and master caution lights are not: they come on for normal things too (packs off for
// take-off, the autopilot switched off), so they cannot tell a failure apart. Stall and overspeed warnings are about
// flying, not the aircraft: they are kept with the flight for the debrief but not posted as faults.
//
// A light must stay on for two reads in a row (about 4 seconds) to count, so tests and flickers are ignored.
// System lights (pumps, packs, generators) are only reported in flight, because many of them are on as a matter
// of course on the ground. The same fault is not reported again within 10 minutes, and at most 15 per flight.

internal enum FaultLevel { Warning, Caution, Fault }

internal sealed record FaultSignal(string Key, string Label, FaultLevel Level, string[] LVars, bool AirborneOnly = false);

internal sealed record FaultProfile(string Name, Func<string, bool> Matches, FaultSignal[] Signals);

internal static class FaultProfiles
{
    private static FaultSignal S(string key, string label, FaultLevel level, bool airborneOnly, params string[] lvars) =>
        new(key, label, level, lvars, airborneOnly);

    public static readonly FaultProfile[] All =
    {
        new("Fenix A320 family", a => a.Contains("fenix") || a.Contains("fnx"), new[]
        {
            S("fire1", "Engine 1 fire", FaultLevel.Warning, false, "I_OH_FIRE_ENG1_BUTTON"),
            S("fire2", "Engine 2 fire", FaultLevel.Warning, false, "I_OH_FIRE_ENG2_BUTTON"),
            S("fireapu", "APU fire", FaultLevel.Warning, false, "I_OH_FIRE_APU_BUTTON"),
            S("hyd1", "Engine 1 hydraulic pump fault", FaultLevel.Fault, true, "I_OH_HYD_ENG_1_PUMP_U"),
            S("hyd2", "Engine 2 hydraulic pump fault", FaultLevel.Fault, true, "I_OH_HYD_ENG_2_PUMP_U"),
            S("pack1", "Pack 1 fault", FaultLevel.Fault, true, "I_OH_PNEUMATIC_PACK_1_U"),
            S("pack2", "Pack 2 fault", FaultLevel.Fault, true, "I_OH_PNEUMATIC_PACK_2_U"),
            S("gen1", "Generator 1 fault", FaultLevel.Fault, true, "I_OH_ELEC_GEN1_U"),
            S("gen2", "Generator 2 fault", FaultLevel.Fault, true, "I_OH_ELEC_GEN2_U"),
        }),
        new("PMDG 737", a => a.Contains("pmdg") && a.Contains("737"), new[]
        {
            S("fire1", "Engine 1 fire", FaultLevel.Warning, false, "switch_6972_73X"),
            S("fireapu", "APU fire", FaultLevel.Warning, false, "switch_6982_73X"),
            S("fire2", "Engine 2 fire", FaultLevel.Warning, false, "switch_6992_73X"),
            S("hydpump", "Hydraulic pump low pressure", FaultLevel.Fault, true, "switch_161_73X", "switch_162_73X", "switch_163_73X", "switch_164_73X"),
        }),
        // the A32NX only shares its master lights, so only the simulator's own engine failures are reported for it
        new("FlyByWire A32NX", a => a.Contains("flybywire") || a.Contains("a32nx"), Array.Empty<FaultSignal>()),
        new("Aerosoft CRJ", a => a.Contains("crj"), new[]
        {
            S("fire", "Engine fire", FaultLevel.Warning, false, "ASCRJ_GSC_ENG_FIRE_ON", "ASCRJ_GSF_ENG_FIRE_ON"),
        }),
        // Asobo / default aircraft and other add-ons: the simulator's own engine failures.
        new("Simulator default", _ => true, Array.Empty<FaultSignal>()),
    };

    public static FaultProfile For(string aircraftTitle, string aircraftPath)
    {
        var a = (aircraftTitle + " " + aircraftPath).ToLowerInvariant();
        return All.First(p => p.Matches(a));
    }
}

// Raw readings for one moment: the profile's lights plus what the simulator itself reports.
internal sealed record FaultReading(FaultProfile Profile, IReadOnlyDictionary<string, bool> Lights,
    bool StallWarning, bool Overspeed, int EngineFailedMask);

// Technical: an aircraft failure (posted to the faults channel). Not technical: a stall or overspeed warning.
internal sealed record DetectedFault(string Key, string Label, FaultLevel Level, bool Technical = true);

internal sealed class FaultMonitor
{
    private readonly Dictionary<string, int> _onCount = new();
    private readonly Dictionary<string, DateTime> _lastReported = new();
    private readonly HashSet<string> _active = new();
    private int _reportedThisFlight;
    private string _flightId = "";

    public const int MaxPerFlight = 15;
    public static readonly TimeSpan Repeat = TimeSpan.FromMinutes(10);

    public string ProfileName { get; private set; } = "";

    // Returns the faults that have just come on and should be reported.
    public List<DetectedFault> Update(FaultReading r, string flightId, bool airborne, bool engineRunning, DateTime now)
    {
        ProfileName = r.Profile.Name;
        if (flightId != _flightId)
        {
            _flightId = flightId;
            _reportedThisFlight = 0;
            _lastReported.Clear();
            _onCount.Clear();
            _active.Clear();
        }

        var signals = new List<(string Key, string Label, FaultLevel Level, bool On)>();
        var handling = new HashSet<string> { "stall", "overspeed" };
        foreach (var s in r.Profile.Signals)
        {
            var on = s.LVars.Any(v => r.Lights.TryGetValue(v, out var lit) && lit);
            var allowed = s.AirborneOnly ? airborne : (airborne || engineRunning);
            signals.Add((s.Key, s.Label, s.Level, on && allowed));
        }
        signals.Add(("stall", "Stall warning", FaultLevel.Warning, r.StallWarning && airborne));
        signals.Add(("overspeed", "Overspeed warning", FaultLevel.Warning, r.Overspeed && airborne));
        for (var e = 0; e < 4; e++)
            signals.Add(($"engfail{e + 1}", $"Engine {e + 1} failure", FaultLevel.Warning, (r.EngineFailedMask & (1 << e)) != 0 && (airborne || engineRunning)));

        var fresh = new List<DetectedFault>();
        foreach (var (key, label, level, on) in signals)
        {
            if (!on)
            {
                _onCount[key] = 0;
                _active.Remove(key);
                continue;
            }
            _onCount[key] = _onCount.GetValueOrDefault(key) + 1;
            if (_onCount[key] < 2 || _active.Contains(key)) continue;    // must be steady for two reads
            _active.Add(key);
            if (_lastReported.TryGetValue(key, out var last) && now - last < Repeat) continue;
            var technical = !handling.Contains(key);
            if (technical && _reportedThisFlight >= MaxPerFlight) continue;
            _lastReported[key] = now;
            if (technical) _reportedThisFlight++;
            fresh.Add(new DetectedFault(key, label, level, technical));
        }
        return fresh;
    }
}
