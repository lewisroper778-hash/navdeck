using System.Runtime.InteropServices;
using System.Text;

namespace NavdeckEfb;

// What the flight engine needs from the simulator, whichever way it is connected.
internal interface ISimLink : IDisposable
{
    string Name { get; }
    bool IsOpen { get; }
    string AircraftTitle { get; }
    DateTime? SimUtc { get; }
    bool TryOpen();
    Sample? Read();
    FaultReading? ReadFaults(bool withLVars, bool withGsx);
    Dictionary<string, double>? ReadGsxStates();
    int PumpLVars(int budget);
    void Close();
}

// Reads the aircraft through Microsoft's SimConnect, built into MSFS 2020 and 2024: no FSUIPC or WASM module needed.
// Calls the native SimConnect.dll (from the MSFS SDK, shipped next to the app) directly. Add-on L:vars are part of
// a SimConnect data definition, so reading them costs the simulator about the same as any other variable.
// Everything here must be called from a single background thread.
internal sealed class SimConnectLink : ISimLink
{
    public string Name => "SimConnect";

    // ---------------------------------------------------------------- native API
    private const string Dll = "SimConnect.dll";
    private const uint UserObject = 0;
    private const uint Unused = 0xFFFFFFFF;

    private enum DataType : uint { Float64 = 4, String256 = 9, String260 = 10 }
    private enum Period : uint { Never = 0, Once = 1, SimFrame = 3 }
    private enum RecvId : uint { Exception = 1, Open = 2, Quit = 3, SimObjectData = 8, SystemState = 15 }

    [DllImport(Dll, CharSet = CharSet.Ansi)] private static extern int SimConnect_Open(out IntPtr handle, string name, IntPtr hWnd, uint userEventWin32, IntPtr hEventHandle, uint configIndex);
    [DllImport(Dll)] private static extern int SimConnect_Close(IntPtr handle);
    [DllImport(Dll, CharSet = CharSet.Ansi)] private static extern int SimConnect_AddToDataDefinition(IntPtr handle, uint defineId, string datumName, string? unitsName, DataType datumType, float epsilon, uint datumId);
    [DllImport(Dll)] private static extern int SimConnect_ClearDataDefinition(IntPtr handle, uint defineId);
    [DllImport(Dll)] private static extern int SimConnect_RequestDataOnSimObject(IntPtr handle, uint requestId, uint defineId, uint objectId, Period period, uint flags, uint origin, uint interval, uint limit);
    [DllImport(Dll, CharSet = CharSet.Ansi)] private static extern int SimConnect_RequestSystemState(IntPtr handle, uint requestId, string state);
    [DllImport(Dll)] private static extern int SimConnect_GetLastSentPacketID(IntPtr handle, out uint id);
    [DllImport(Dll)] private static extern int SimConnect_GetNextDispatch(IntPtr handle, out IntPtr data, out uint size);

    // ---------------------------------------------------------------- definitions
    private const uint DefMain = 1, DefTitle = 2, DefFaults = 3, DefLVars = 4, DefTouch = 5, DefDeck = 6;
    private const uint ReqMain = 1, ReqTitle = 2, ReqFaults = 3, ReqLVars = 4, ReqAircraftPath = 5, ReqTouch = 6, ReqDeck = 7;

    // What tracking a flight needs. Nice-to-have readings go in DeckVars, so they can never hold these up.
    internal static readonly (string Name, string Unit)[] MainVars =
    {
        ("SIM ON GROUND", "Bool"),                         // 0
        ("GROUND VELOCITY", "knots"),                      // 1
        ("PLANE TOUCHDOWN NORMAL VELOCITY", "feet per second"), // 2
        ("BRAKE PARKING POSITION", "Bool"),                // 3
        ("FUEL TOTAL QUANTITY WEIGHT", "pounds"),          // 4
        ("PLANE LATITUDE", "degrees"),                     // 5
        ("PLANE LONGITUDE", "degrees"),                    // 6
        ("PLANE ALTITUDE", "feet"),                        // 7
        ("PLANE HEADING DEGREES TRUE", "degrees"),         // 8
        ("RADIO HEIGHT", "feet"),                          // 9
        ("VERTICAL SPEED", "feet per minute"),             // 10
        ("GENERAL ENG COMBUSTION:1", "Bool"),              // 11
        ("GROUND ALTITUDE", "feet"),                       // 12
        ("GEAR HANDLE POSITION", "Bool"),                  // 13
        ("AIRSPEED INDICATED", "knots"),                   // 14
        ("ZULU TIME", "seconds"),                          // 15
        ("ZULU DAY OF YEAR", "number"),                    // 16
        ("ZULU YEAR", "number"),                           // 17
        ("CRASH FLAG", "number"),                          // 18: non-zero after a crash
        ("CRASH SEQUENCE", "number"),                      // 19
        ("PLANE PITCH DEGREES", "degrees"),                // 20: negative = nose up
        ("PLANE BANK DEGREES", "degrees"),                 // 21
        ("G FORCE", "GForce"),                             // 22
        ("AIRSPEED MACH", "mach"),                         // 23
        ("AMBIENT TEMPERATURE", "celsius"),                // 24
        ("AMBIENT WIND DIRECTION", "degrees"),             // 25
        ("AMBIENT WIND VELOCITY", "knots"),                // 26
    };

    // For the Flight deck page: engines, flaps, speed brake, lights, altimeter setting, autopilot.
    internal static readonly (string Name, string Unit)[] DeckVars =
    {
        ("TURB ENG N1:1", "percent"),                      // 0
        ("TURB ENG N1:2", "percent"),                      // 1
        ("FLAPS HANDLE INDEX", "number"),                  // 2
        ("FLAPS HANDLE PERCENT", "percent"),               // 3
        ("SPOILERS HANDLE POSITION", "percent"),           // 4
        ("LIGHT BEACON", "Bool"),                          // 5
        ("LIGHT NAV", "Bool"),                             // 6
        ("LIGHT STROBE", "Bool"),                          // 7
        ("LIGHT LANDING", "Bool"),                         // 8
        ("LIGHT TAXI", "Bool"),                            // 9
        ("KOHLSMAN SETTING MB", "millibars"),              // 10
        ("AUTOPILOT MASTER", "Bool"),                      // 11
    };

    // Sent on every simulator frame while the aircraft is close to the ground, so the touchdown is never missed.
    internal static readonly (string Name, string Unit)[] TouchVars =
    {
        ("SIM ON GROUND", "Bool"),                         // 0
        ("VERTICAL SPEED", "feet per minute"),             // 1
        ("RADIO HEIGHT", "feet"),                          // 2
        ("G FORCE", "GForce"),                             // 3
    };

    internal static readonly (string Name, string Unit)[] FaultVars =
    {
        ("STALL WARNING", "Bool"), ("OVERSPEED WARNING", "Bool"),
        ("ENG FAILED:1", "Bool"), ("ENG FAILED:2", "Bool"), ("ENG FAILED:3", "Bool"), ("ENG FAILED:4", "Bool"),
    };

    private readonly SimVarSet _mainSet = new(MainVars), _deckSet = new(DeckVars), _touchSet = new(TouchVars), _faultSet = new(FaultVars);
    private readonly Dictionary<uint, (SimVarSet Set, int Index)> _sent = new();   // which message asked for which variable
    private double[]? _deck;
    private DateTime _lastDeckAsk = DateTime.MinValue;
    private IntPtr _h = IntPtr.Zero;
    private readonly AutoResetEvent _event = new(false);
    private string _aircraftPath = "";
    private double[]? _faults;
    private List<string> _lvarNames = new();
    private readonly Dictionary<string, double> _lvarCache = new();
    private DateTime _lastLVarRead = DateTime.MinValue;
    private DateTime _lastTitleRead = DateTime.MinValue;
    private static bool? _dllPresent;
    private int _noAnswer;
    private TouchdownCapture _touch = new();
    private bool _framesOn;

    public bool IsOpen => _h != IntPtr.Zero;
    public string AircraftTitle { get; private set; } = "";
    public DateTime? SimUtc { get; private set; }
    public string? LastError { get; private set; }

    public bool TryOpen()
    {
        if (IsOpen) return true;
        _dllPresent ??= File.Exists(Path.Combine(AppContext.BaseDirectory, Dll));
        if (_dllPresent == false) { LastError = "SimConnect.dll is missing"; return false; }
        try
        {
            if (SimConnect_Open(out var h, "NAVDECK EFB", IntPtr.Zero, 0, _event.SafeWaitHandle.DangerousGetHandle(), 0) < 0 || h == IntPtr.Zero)
                return false;     // simulator not running
            _h = h;
            _sent.Clear();
            _main = _deck = _faults = null;
            _lastDeckAsk = DateTime.MinValue;
            Define(DefMain, _mainSet);
            Check(SimConnect_AddToDataDefinition(_h, DefTitle, "TITLE", null, DataType.String256, 0, Unused));
            Define(DefFaults, _faultSet);
            Define(DefTouch, _touchSet);
            Define(DefDeck, _deckSet);
            _touch = new TouchdownCapture();
            _framesOn = false;
            _lvarNames = new List<string>();
            _lvarCache.Clear();
            _lastTitleRead = DateTime.MinValue;
            _noAnswer = 0;
            return true;
        }
        catch (DllNotFoundException ex) { LastError = ex.Message; _dllPresent = false; Close(); return false; }
        catch (BadImageFormatException ex) { LastError = ex.Message; _dllPresent = false; Close(); return false; }
        catch (Exception ex) { LastError = ex.Message; Close(); return false; }
    }

    private void Define(uint defineId, SimVarSet set)
    {
        set.Reset();
        for (var i = 0; i < set.Vars.Count; i++)
        {
            Check(SimConnect_AddToDataDefinition(_h, defineId, set.Vars[i].Name, set.Vars[i].Unit, DataType.Float64, 0, Unused));
            if (SimConnect_GetLastSentPacketID(_h, out var id) >= 0) _sent[id] = (set, i);
        }
    }

    private static void Check(int hr)
    {
        if (hr < 0) throw new IOException($"SimConnect error 0x{hr:X8}");
    }

    // Sends a request and waits (briefly) for its answer, handling anything else that arrives meanwhile.
    private bool Request(uint requestId, Func<bool> send, int timeoutMs = 400)
    {
        _got.Remove(requestId);
        if (!send()) return false;
        var until = Environment.TickCount64 + timeoutMs;
        while (true)
        {
            Drain();
            if (!IsOpen) return false;
            if (_got.Contains(requestId)) return true;
            var left = until - Environment.TickCount64;
            if (left <= 0) return false;
            _event.WaitOne((int)Math.Min(left, 50));
        }
    }

    private readonly HashSet<uint> _got = new();
    private double[]? _main;

    private void Drain()
    {
        while (IsOpen && SimConnect_GetNextDispatch(_h, out var p, out var size) >= 0 && p != IntPtr.Zero && size >= 12)
        {
            var id = (RecvId)(uint)Marshal.ReadInt32(p, 8);
            switch (id)
            {
                case RecvId.Quit:
                    Close();
                    return;
                case RecvId.SimObjectData:
                {
                    var req = (uint)Marshal.ReadInt32(p, 12);
                    var count = (int)(uint)Marshal.ReadInt32(p, 36);
                    const int dataAt = 40;
                    if (req == ReqTitle)
                        AircraftTitle = ReadString(p + dataAt, 256);
                    else
                    {
                        var n = Math.Max(0, Math.Min(count, (int)((size - dataAt) / 8)));
                        var values = new double[n];
                        for (var i = 0; i < n; i++) values[i] = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, dataAt + i * 8));
                        if (req == ReqTouch)
                        {
                            if (_touchSet.Read(values) is { } t) _touch.Frame(t[0] > 0.5, t[1], t[2], t[3]);
                            break;      // every frame: not an answer anyone waits for
                        }
                        if (req == ReqMain) _main = _mainSet.Read(values);
                        else if (req == ReqDeck) _deck = _deckSet.Read(values);
                        else if (req == ReqFaults) _faults = _faultSet.Read(values);
                        else if (req == ReqLVars)
                            for (var i = 0; i < values.Length && i < _lvarNames.Count; i++) _lvarCache[_lvarNames[i]] = values[i];
                    }
                    _got.Add(req);
                    break;
                }
                case RecvId.SystemState:
                {
                    var req = (uint)Marshal.ReadInt32(p, 12);
                    if (req == ReqAircraftPath) _aircraftPath = ReadString(p + 24, 260);
                    _got.Add(req);
                    break;
                }
                case RecvId.Exception:
                    // a variable this simulator does not have, or an L:var this aircraft does not have; the rest keeps working
                    if (_sent.TryGetValue((uint)Marshal.ReadInt32(p, 16), out var asked) && asked.Set.Reject(asked.Index) is { } unknown)
                        TrackLog.Write($"SimConnect: the simulator does not have \"{unknown}\", carrying on without it");
                    LastError = $"SimConnect exception {(uint)Marshal.ReadInt32(p, 12)}";
                    break;
            }
        }
    }

    private static string ReadString(IntPtr p, int max)
    {
        var bytes = new byte[max];
        Marshal.Copy(p, bytes, 0, max);
        var end = Array.IndexOf(bytes, (byte)0);
        return Encoding.UTF8.GetString(bytes, 0, end < 0 ? max : end).Trim();
    }

    public Sample? Read()
    {
        if (!IsOpen) return null;
        try
        {
            // the aircraft title and folder every 10 seconds (it only changes when another aircraft is loaded)
            if ((DateTime.UtcNow - _lastTitleRead).TotalSeconds >= 10)
            {
                _lastTitleRead = DateTime.UtcNow;
                Request(ReqTitle, () => SimConnect_RequestDataOnSimObject(_h, ReqTitle, DefTitle, UserObject, Period.Once, 0, 0, 0, 0) >= 0);
                Request(ReqAircraftPath, () => SimConnect_RequestSystemState(_h, ReqAircraftPath, "AircraftLoaded") >= 0);
            }
            if (!Request(ReqMain, () => SimConnect_RequestDataOnSimObject(_h, ReqMain, DefMain, UserObject, Period.Once, 0, 0, 0, 0) >= 0))
            {
                // no answer: loading screen or main menu, or the simulator stopped without saying so
                if (++_noAnswer >= 150) { LastError = "no answer from the simulator"; Close(); }
                return null;
            }
            if (_main is not { } v)
            {
                if (++_noAnswer == 20) TrackLog.Write("SimConnect answers, but without the aircraft data");
                return null;
            }
            _noAnswer = 0;
            // asked for once a second and picked up on the next pass: tracking never waits for it
            if ((DateTime.UtcNow - _lastDeckAsk).TotalMilliseconds >= 900)
            {
                _lastDeckAsk = DateTime.UtcNow;
                SimConnect_RequestDataOnSimObject(_h, ReqDeck, DefDeck, UserObject, Period.Once, 0, 0, 0, 0);
            }
            double Or(int i, double other = 0) => double.IsFinite(v[i]) ? v[i] : other;
            SimUtc = SimClock(v[17], v[16], v[15]);
            var sample = new Sample(
                OnGround: v[0] > 0.5,
                GroundSpeedKt: Or(1),
                TouchdownFpm: Or(2) * 60.0,
                ParkingBrake: v[3] > 0.5,
                FuelLb: (int)Math.Round(Or(4)),
                Lat: Or(5),
                Lon: Or(6),
                AltFt: Or(7),
                HeadingDeg: (Or(8) % 360 + 360) % 360,
                RadioAltFt: v[9],
                VerticalSpeedFpm: v[10],
                Engine1On: v[11] > 0.5,
                GroundElevFt: v[12],
                GearDown: v[13] > 0.5,
                IasKt: v[14],
                PitchDeg: -v[20],
                BankDeg: v[21],
                GForce: v[22],
                Mach: v[23],
                OatC: v[24],
                WindDirDeg: v[25],
                WindKt: v[26],
                Crashed: v[18] > 0.5 || v[19] > 0.5,
                Deck: _deck is { } d ? new DeckReadings(d[0], d[1], d[2], d[3], d[4], d[5] > 0.5, d[6] > 0.5, d[7] > 0.5, d[8] > 0.5, d[9] > 0.5, d[10], d[11] > 0.5) : null);
            WatchTouchdown(sample);
            return sample with { FrameTouchdownFpm = _touch.ContactFpm, FrameTouchdownG = _touch.ContactPeakG };
        }
        catch (Exception ex)
        {
            LastError = ex.Message;
            Close();
            return null;
        }
    }

    // Every-frame data from just above the ground until the aircraft has slowed down on the runway. Asking for it all
    // the time would cost the simulator for nothing, so it is only on for the last few hundred feet and the rollout.
    private void WatchTouchdown(Sample s)
    {
        var agl = s.AglFt;
        if (!s.OnGround && double.IsFinite(agl) && agl > TouchdownCapture.ArmAboveFt) _touch.Arm();
        var want = s.OnGround ? _framesOn && s.GroundSpeedKt > 30 : double.IsFinite(agl) && agl < 400;
        if (want == _framesOn) return;
        if (SimConnect_RequestDataOnSimObject(_h, ReqTouch, DefTouch, UserObject, want ? Period.SimFrame : Period.Never, 0, 0, 0, 0) < 0) return;
        _framesOn = want;
        _touch.Gap();
    }

    private static DateTime? SimClock(double year, double day, double seconds)
    {
        if (!double.IsFinite(year + day + seconds) || year < 1950 || year > 2200 || day < 1 || day > 366 || seconds < 0 || seconds >= 86400) return null;
        return new DateTime((int)year, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddDays((int)day - 1).AddSeconds(Math.Floor(seconds));
    }

    // SimConnect reads every L:var in one request, so there is nothing to spread out.
    public int PumpLVars(int budget) => 0;

    public FaultReading? ReadFaults(bool withLVars, bool withGsx)
    {
        if (!IsOpen) return null;
        try
        {
            Request(ReqFaults, () => SimConnect_RequestDataOnSimObject(_h, ReqFaults, DefFaults, UserObject, Period.Once, 0, 0, 0, 0) >= 0);
            var profile = FaultProfiles.For(AircraftTitle, _aircraftPath);
            var names = withLVars ? profile.Signals.SelectMany(x => x.LVars).Distinct().ToList() : new List<string>();
            var wanted = withLVars && withGsx ? names.Concat(GroundCharges.GsxServices.Select(g => g.LVar)).Distinct().ToList() : names;
            if (!wanted.SequenceEqual(_lvarNames))
            {
                SimConnect_ClearDataDefinition(_h, DefLVars);
                _lvarNames = new List<string>();
                foreach (var n in wanted)
                    if (SimConnect_AddToDataDefinition(_h, DefLVars, "L:" + n, "number", DataType.Float64, 0, Unused) >= 0) _lvarNames.Add(n);
                foreach (var k in _lvarCache.Keys.Where(k => !_lvarNames.Contains(k)).ToList()) _lvarCache.Remove(k);
            }
            // add-on lights every 2 seconds is plenty; GSX states likewise
            if (_lvarNames.Count > 0 && (DateTime.UtcNow - _lastLVarRead).TotalSeconds >= 1.9)
            {
                _lastLVarRead = DateTime.UtcNow;
                Request(ReqLVars, () => SimConnect_RequestDataOnSimObject(_h, ReqLVars, DefLVars, UserObject, Period.Once, 0, 0, 0, 0) >= 0);
            }
            var lights = new Dictionary<string, bool>();
            foreach (var n in names)
                if (_lvarCache.TryGetValue(n, out var val)) lights[n] = Math.Abs(val) > 0.5;
            var f = _faults ?? new double[FaultVars.Length];
            var engines = 0;
            for (var i = 0; i < 4 && 2 + i < f.Length; i++) if (f[2 + i] > 0.5) engines |= 1 << i;
            return new FaultReading(profile, lights, f.Length > 0 && f[0] > 0.5, f.Length > 1 && f[1] > 0.5, engines);
        }
        catch (Exception ex)
        {
            LastError = ex.Message;
            return null;
        }
    }

    public Dictionary<string, double>? ReadGsxStates()
    {
        var states = new Dictionary<string, double>();
        foreach (var (lvar, _) in GroundCharges.GsxServices)
            if (_lvarCache.TryGetValue(lvar, out var v)) states[lvar] = v;
        return states.Count > 0 ? states : null;
    }

    public void Close()
    {
        var h = _h;
        _h = IntPtr.Zero;
        if (h != IntPtr.Zero)
        {
            try { SimConnect_Close(h); } catch (Exception) { }
        }
    }

    public void Dispose()
    {
        Close();
        _event.Dispose();
    }
}
