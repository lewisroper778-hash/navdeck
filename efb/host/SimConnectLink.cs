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
    [DllImport(Dll)] private static extern int SimConnect_GetNextDispatch(IntPtr handle, out IntPtr data, out uint size);

    // ---------------------------------------------------------------- definitions
    private const uint DefMain = 1, DefTitle = 2, DefFaults = 3, DefLVars = 4, DefTouch = 5;
    private const uint ReqMain = 1, ReqTitle = 2, ReqFaults = 3, ReqLVars = 4, ReqAircraftPath = 5, ReqTouch = 6;

    private static readonly (string Name, string Unit)[] MainVars =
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
        // 3.1: for the Flight deck page (engines, flaps, speed brake, lights, baro, autopilot)
        ("GENERAL ENG N1:1", "percent"),                   // 27
        ("GENERAL ENG N1:2", "percent"),                   // 28
        ("FLAPS HANDLE INDEX", "number"),                  // 29
        ("SPOILERS HANDLE POSITION", "percent"),           // 30
        ("LIGHT BEACON", "Bool"),                          // 31
        ("LIGHT NAV", "Bool"),                             // 32
        ("LIGHT STROBE", "Bool"),                          // 33
        ("LIGHT LANDING", "Bool"),                         // 34
        ("LIGHT TAXI", "Bool"),                            // 35
        ("KOHLSMAN SETTING MB", "millibars"),              // 36
        ("AUTOPILOT MASTER", "Bool"),                      // 37
        ("FLAPS HANDLE PERCENT", "percent"),               // 38
    };

    // Sent on every simulator frame while the aircraft is close to the ground, so the touchdown is never missed.
    private static readonly (string Name, string Unit)[] TouchVars =
    {
        ("SIM ON GROUND", "Bool"),                         // 0
        ("VERTICAL SPEED", "feet per minute"),             // 1
        ("RADIO HEIGHT", "feet"),                          // 2
        ("G FORCE", "GForce"),                             // 3
    };

    private static readonly (string Name, string Unit)[] FaultVars =
    {
        ("STALL WARNING", "Bool"), ("OVERSPEED WARNING", "Bool"),
        ("ENG FAILED:1", "Bool"), ("ENG FAILED:2", "Bool"), ("ENG FAILED:3", "Bool"), ("ENG FAILED:4", "Bool"),
    };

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
            foreach (var (name, unit) in MainVars) Check(SimConnect_AddToDataDefinition(_h, DefMain, name, unit, DataType.Float64, 0, Unused));
            Check(SimConnect_AddToDataDefinition(_h, DefTitle, "TITLE", null, DataType.String256, 0, Unused));
            foreach (var (name, unit) in FaultVars) Check(SimConnect_AddToDataDefinition(_h, DefFaults, name, unit, DataType.Float64, 0, Unused));
            foreach (var (name, unit) in TouchVars) Check(SimConnect_AddToDataDefinition(_h, DefTouch, name, unit, DataType.Float64, 0, Unused));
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
                            if (values.Length >= TouchVars.Length) _touch.Frame(values[0] > 0.5, values[1], values[2], values[3]);
                            break;      // every frame: not an answer anyone waits for
                        }
                        if (req == ReqMain) _main = values;
                        else if (req == ReqFaults) _faults = values;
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
                    // e.g. an L:var name this aircraft does not have; the rest keeps working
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
            _noAnswer = 0;
            var v = _main!;
            if (v.Length < MainVars.Length) return null;
            SimUtc = SimClock(v[17], v[16], v[15]);
            var sample = new Sample(
                OnGround: v[0] > 0.5,
                GroundSpeedKt: v[1],
                TouchdownFpm: v[2] * 60.0,
                ParkingBrake: v[3] > 0.5,
                FuelLb: (int)Math.Round(v[4]),
                Lat: v[5],
                Lon: v[6],
                AltFt: v[7],
                HeadingDeg: (v[8] % 360 + 360) % 360,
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
                Deck: new DeckReadings(v[27], v[28], v[29], v[38], v[30], v[31] > 0.5, v[32] > 0.5, v[33] > 0.5, v[34] > 0.5, v[35] > 0.5, v[36], v[37] > 0.5));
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
        if (year < 1950 || year > 2200 || day < 1 || day > 366 || seconds < 0 || seconds >= 86400) return null;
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
