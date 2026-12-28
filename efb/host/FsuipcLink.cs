using FSUIPC;

namespace NavdeckEfb;

// One snapshot of the aircraft. Only used on the UI thread after being read on the sim thread.
// Engines, flaps, speed brake, lights, the altimeter setting and the autopilot, for the Flight deck page.
internal sealed record DeckReadings(double N1Left, double N1Right, double FlapsIndex, double FlapsPercent, double SpoilersPercent,
    bool Beacon, bool Nav, bool Strobe, bool Landing, bool Taxi, double BaroMb, bool Autopilot);

internal readonly record struct Sample(
    bool OnGround,
    double GroundSpeedKt,
    double TouchdownFpm,
    bool ParkingBrake,
    int FuelLb,
    double Lat = 0,
    double Lon = 0,
    double AltFt = 0,
    double HeadingDeg = 0,
    double RadioAltFt = double.NaN,
    double VerticalSpeedFpm = double.NaN,
    bool Engine1On = true,
    double GroundElevFt = double.NaN,
    bool? GearDown = null,
    double IasKt = double.NaN,
    bool Crashed = false,
    double PitchDeg = double.NaN,      // nose up positive
    double BankDeg = double.NaN,       // absolute value is what passengers feel
    double GForce = double.NaN,
    double Mach = double.NaN,
    double OatC = double.NaN,
    double WindDirDeg = double.NaN,
    double WindKt = double.NaN,
    // from the frame-by-frame touchdown capture (SimConnect only): the landing rate in the frame before the wheels
    // touched, and the peak G just after; NaN until the aircraft has touched down
    double FrameTouchdownFpm = double.NaN,
    double FrameTouchdownG = double.NaN,
    // the Flight deck page's extra readings (SimConnect only; null with FSUIPC)
    DeckReadings? Deck = null)
{
    // Height above the ground: the radio altimeter, or altitude minus ground elevation when the
    // aircraft's radio altimeter reads nothing (some MSFS aircraft, or above its range).
    public double AglFt =>
        double.IsFinite(RadioAltFt) && RadioAltFt > 1 ? RadioAltFt :
        double.IsFinite(GroundElevFt) ? Math.Max(0, AltFt - GroundElevFt) : RadioAltFt;

    public bool HasPosition =>
        double.IsFinite(Lat) && double.IsFinite(Lon) &&
        Lat is >= -90 and <= 90 && Lon is >= -180 and <= 180 &&
        !(Lat == 0 && Lon == 0);
}

// Reads the aircraft state from FSUIPC7 (the free, unregistered version is enough).
// Everything here must be called from a single background thread.
internal sealed class FsuipcLink : ISimLink
{
    public string Name => "FSUIPC";
    private const double MpsToFpm = 196.850394;
    private const double MpsToKt = 1.94384449;
    private const string Group = "navdeck";

    private readonly Offset<short> _onGround = new(Group, 0x0366);
    private readonly Offset<int> _groundSpeed = new(Group, 0x02B4);      // m/s * 65536
    private readonly Offset<int> _vsTouchdown = new(Group, 0x030C);      // m/s * 256, latched at touchdown
    private readonly Offset<short> _parkingBrake = new(Group, 0x0BC8);   // 0 off, 32767 on
    private readonly Offset<int> _fuelLb = new(Group, 0x126C);           // total fuel weight, pounds
    private readonly Offset<string> _title = new(Group, 0x3D00, 256);
    private readonly Offset<long> _lat = new(Group, 0x0560);
    private readonly Offset<long> _lon = new(Group, 0x0568);
    private readonly Offset<uint> _heading = new(Group, 0x0580);         // true heading
    private readonly Offset<long> _alt = new(Group, 0x0570);             // metres * 65536 * 65536
    private readonly Offset<int> _radioAlt = new(Group, 0x31E4);         // metres * 65536
    private readonly Offset<int> _verticalSpeed = new(Group, 0x02C8);    // m/s * 256
    private readonly Offset<int> _groundElev = new(Group, 0x0020);       // metres * 256
    private readonly Offset<short> _crashed = new(Group, 0x0840);       // 1 when the simulator detects a crash
    private readonly Offset<int> _pitch = new(Group, 0x0578);           // pitch, 360/2^32 degrees, negative = nose up
    private readonly Offset<int> _bank = new(Group, 0x057C);            // bank, 360/2^32 degrees
    private readonly Offset<short> _gforce = new(Group, 0x11BA);        // G force * 625
    private readonly Offset<short> _mach = new(Group, 0x11C6);          // Mach * 20480
    private readonly Offset<short> _oat = new(Group, 0x0E8C);           // outside air temperature, °C * 256
    private readonly Offset<short> _windKt = new(Group, 0x0E90);        // wind at the aircraft, knots
    private readonly Offset<ushort> _windDir = new(Group, 0x0E92);      // wind direction, 360/65536 degrees
    private readonly Offset<int> _ias = new(Group, 0x02BC);              // indicated airspeed, knots * 128
    private readonly Offset<int> _gearHandle = new(Group, 0x0BE8);       // 0 up, 16383 down
    private readonly Offset<short> _engine1 = new(Group, 0x0894);        // combustion flag
    private readonly Offset<byte> _second = new(Group, 0x023A);          // simulator clock
    private readonly Offset<byte> _zuluHour = new(Group, 0x023B);
    private readonly Offset<byte> _zuluMinute = new(Group, 0x023C);
    private readonly Offset<short> _dayOfYear = new(Group, 0x023E);
    private readonly Offset<short> _year = new(Group, 0x0240);

    // Fault monitoring, read every couple of seconds (see FaultMonitor).
    private const string FaultGroup = "navdeck-faults";
    private readonly Offset<byte> _stallWarning = new(FaultGroup, 0x036C);
    private readonly Offset<byte> _overspeed = new(FaultGroup, 0x036D);
    private readonly Offset<byte> _engineFailed = new(FaultGroup, 0x0B6B);     // one bit per engine
    private readonly Offset<string> _aircraftPath = new(FaultGroup, 0x3C00, 256);
    private DateTime _lvarsPausedUntil = DateTime.MinValue;

    // Add-on L:vars (warning lights, GSX states) are read a couple at a time on each pass rather than all at once.
    // Every L:var read makes FSUIPC7's WASM module run code inside the simulator, and reading twenty or thirty in
    // one burst caused visible stutters. The values are cached; fault and GSX checks use the cache.
    private readonly Dictionary<string, double> _lvarCache = new();
    private readonly Dictionary<string, (int Fails, DateTime Until)> _lvarBad = new();
    private readonly Queue<string> _lvarQueue = new();
    private HashSet<string> _lvarWanted = new();
    private int _lvarFailRun;

    public void WantLVars(IEnumerable<string> names)
    {
        var set = names.ToHashSet();
        if (set.SetEquals(_lvarWanted)) return;
        _lvarWanted = set;
        _lvarQueue.Clear();
        foreach (var k in _lvarCache.Keys.Where(k => !set.Contains(k)).ToList()) _lvarCache.Remove(k);
    }

    // Reads up to `budget` L:vars from the queue. Returns how many were read.
    public int PumpLVars(int budget)
    {
        var now = DateTime.UtcNow;
        if (budget <= 0 || _lvarWanted.Count == 0 || now < _lvarsPausedUntil) return 0;
        if (_lvarQueue.Count == 0) foreach (var n in _lvarWanted) _lvarQueue.Enqueue(n);
        var read = 0;
        var guard = _lvarQueue.Count;
        while (read < budget && _lvarQueue.Count > 0 && guard-- > 0)
        {
            var name = _lvarQueue.Dequeue();
            if (_lvarBad.TryGetValue(name, out var bad) && bad.Until > now) continue;    // missing on this aircraft: skip for a while
            read++;
            try
            {
                _lvarCache[name] = FSUIPCConnection.ReadLVar("L:" + name);
                _lvarBad.Remove(name);
                _lvarFailRun = 0;
            }
            catch (Exception)
            {
                var fails = (_lvarBad.TryGetValue(name, out var b) ? b.Fails : 0) + 1;
                _lvarBad[name] = (fails, fails >= 3 ? now.AddMinutes(10) : DateTime.MinValue);
                if (++_lvarFailRun >= Math.Max(4, _lvarWanted.Count)) { _lvarsPausedUntil = now.AddMinutes(1); _lvarFailRun = 0; }   // no WASM module: try again later
            }
        }
        return read;
    }

    // GSX service states (FSDT_GSX_*_STATE L:vars), for automatic ground service receipts. From the cache.
    public Dictionary<string, double>? ReadGsxStates()
    {
        var states = new Dictionary<string, double>();
        foreach (var (lvar, _) in GroundCharges.GsxServices)
            if (_lvarCache.TryGetValue(lvar, out var v)) states[lvar] = v;
        return states.Count > 0 ? states : null;
    }

    public bool IsOpen => FSUIPCConnection.IsOpen;
    public string AircraftTitle { get; private set; } = "";

    // Reads the warning lights of the loaded aircraft. Add-on lights are local variables (L:vars), read through
    // FSUIPC7's WASM module; when that is not installed, only the simulator's own fault indications are used.
    public FaultReading? ReadFaults(bool withLVars, bool withGsx)
    {
        try
        {
            FSUIPCConnection.Process(FaultGroup);
            var profile = FaultProfiles.For(AircraftTitle, (_aircraftPath.Value ?? "").Trim('\0', ' '));
            var names = withLVars ? profile.Signals.SelectMany(x => x.LVars).Distinct().ToList() : new List<string>();
            WantLVars(withLVars && withGsx ? names.Concat(GroundCharges.GsxServices.Select(g => g.LVar)) : names);
            var lights = new Dictionary<string, bool>();
            foreach (var name in names)
                if (_lvarCache.TryGetValue(name, out var v)) lights[name] = Math.Abs(v) > 0.5;
            return new FaultReading(profile, lights, _stallWarning.Value != 0, _overspeed.Value != 0, _engineFailed.Value & 0x0F);
        }
        catch (Exception)
        {
            return null;
        }
    }
    public DateTime? SimUtc { get; private set; }

    private DateTime? ReadSimClock()
    {
        int year = _year.Value, day = _dayOfYear.Value, hour = _zuluHour.Value, minute = _zuluMinute.Value, second = _second.Value;
        if (year < 1950 || year > 2200 || day < 1 || day > 366 || hour > 23 || minute > 59 || second > 59) return null;
        return new DateTime(year, 1, 1, hour, minute, second, DateTimeKind.Utc).AddDays(day - 1);
    }

    public bool TryOpen()
    {
        if (FSUIPCConnection.IsOpen) return true;
        try
        {
            FSUIPCConnection.Open();
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    public Sample? Read()
    {
        try
        {
            FSUIPCConnection.Process(Group);
            AircraftTitle = (_title.Value ?? "").Trim('\0', ' ');
            SimUtc = ReadSimClock();
            return new Sample(
                OnGround: _onGround.Value != 0,
                GroundSpeedKt: _groundSpeed.Value / 65536.0 * MpsToKt,
                TouchdownFpm: _vsTouchdown.Value / 256.0 * MpsToFpm,
                ParkingBrake: _parkingBrake.Value > 16000,
                FuelLb: _fuelLb.Value,
                Lat: _lat.Value * 90.0 / (10001750.0 * 65536.0 * 65536.0),
                Lon: _lon.Value * 360.0 / (65536.0 * 65536.0 * 65536.0 * 65536.0),
                AltFt: _alt.Value / (65536.0 * 65536.0) * 3.28084,
                HeadingDeg: _heading.Value * 360.0 / 4294967296.0,
                RadioAltFt: _radioAlt.Value / 65536.0 * 3.28084,
                VerticalSpeedFpm: _verticalSpeed.Value / 256.0 * MpsToFpm,
                Engine1On: _engine1.Value != 0,
                GroundElevFt: _groundElev.Value / 256.0 * 3.28084,
                GearDown: _gearHandle.Value > 8000,
                IasKt: _ias.Value / 128.0,
                PitchDeg: -_pitch.Value * 360.0 / 4294967296.0,
                BankDeg: _bank.Value * 360.0 / 4294967296.0,
                GForce: _gforce.Value / 625.0,
                Mach: _mach.Value / 20480.0,
                OatC: _oat.Value / 256.0,
                WindDirDeg: _windDir.Value * 360.0 / 65536.0,
                WindKt: _windKt.Value,
                Crashed: _crashed.Value != 0);
        }
        catch (Exception)
        {
            Close();
            return null;
        }
    }

    public void Close()
    {
        try
        {
            if (FSUIPCConnection.IsOpen) FSUIPCConnection.Close();
        }
        catch (Exception)
        {
            // Nothing useful to do; the next TryOpen starts clean.
        }
    }

    public void Dispose() => Close();
}
