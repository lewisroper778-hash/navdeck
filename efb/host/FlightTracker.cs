namespace NavdeckEfb;

internal enum Stage { Parked, TaxiOut, Airborne, TaxiIn, Arrived }

internal sealed record SimEvent(string Type);

// Turns sim samples into gate-out / take-off / landing / gate-in events, each fired once per flight.
internal sealed class FlightTracker
{
    private DateTime? _stillSince, _movingSince;
    private DateTime? _contactAt, _groundSince, _airSince, _contactClock;
    private double? _moveLat, _moveLon;
    private int _contactRate;
    private double? _contactLat, _contactLon, _contactGs, _contactTrack;
    private double? _contactIas, _contactPitch, _contactBank, _contactWindDeg, _contactWindKt;
    private double? _pitch50, _flareFt, _peakG, _contactPeakG, _contactFlareFt;
    private static double? Finite(double v) => double.IsFinite(v) ? v : null;
    private double? _prevLat, _prevLon, _lastApproachTrack;
    private double _lastAirborneVs = double.NaN;
    private bool _contactFromFrames;
    private double? _contactSimFpm, _contactLastVs;

    public Stage Stage { get; private set; } = Stage.Parked;
    public int? LandingRate { get; private set; }
    // touchdown details for the arrival sidebar; the rollout ends where the ground speed drops below ConfirmBelowKt
    public double? TouchdownIasKt { get; private set; }
    public double? TouchdownPitchDeg { get; private set; }
    public double? TouchdownPeakG { get; private set; }
    public double? TouchdownFlareFt { get; private set; }
    public double? TouchdownBankDeg { get; private set; }
    public double? TouchdownWindDeg { get; private set; }
    public double? TouchdownWindKt { get; private set; }
    // How the landing rate was found, with the other figures, for the tracking log.
    public string? TouchdownNote { get; private set; }
    public double? RolloutEndLat { get; private set; }
    public double? RolloutEndLon { get; private set; }
    public double? TouchdownLat { get; private set; }
    public double? TouchdownLon { get; private set; }
    public double? TouchdownGroundSpeedKt { get; private set; }
    public double? ApproachTrackDeg { get; private set; }
    public DateTime? TouchdownTime { get; private set; }

    // A wheel contact only becomes the landing once the aircraft stays on the ground and slows down.
    // Lifting off again before that is a bounce (kept as one landing) or a touch-and-go.
    private const double ConfirmBelowKt = 40;
    private static readonly TimeSpan ConfirmAfter = TimeSpan.FromSeconds(6);
    private const double ConfirmAfterBelowKt = 80;

    // now: the flight clock (simulator or real time, recorded in the log).
    // mono: the PC's own clock, used for every "how long has it been" check, so pausing the simulator or
    // changing its time cannot stall the detection. Defaults to now (the self-test drives both together).
    public SimEvent? Update(Sample s, DateTime now, DateTime? mono = null)
    {
        var clock = now;
        now = mono ?? now;
        if (!s.OnGround && s.GroundSpeedKt > 40 && s.HasPosition)
        {
            if (_prevLat is { } la && _prevLon is { } lo)
            {
                var north = (s.Lat - la) * 111195;
                var east = (s.Lon - lo) * 111195 * Math.Cos(s.Lat * Math.PI / 180);
                if (Math.Sqrt(north * north + east * east) >= 5)
                    _lastApproachTrack = Bearing(la, lo, s.Lat, s.Lon);
            }
            _prevLat = s.Lat;
            _prevLon = s.Lon;
        }
        if (!s.OnGround && double.IsFinite(s.VerticalSpeedFpm))
            _lastAirborneVs = s.VerticalSpeedFpm;

        TrackApproachEnd(s);
        switch (Stage)
        {
            case Stage.Parked:
                // Off blocks = really moving on the ground for 3 seconds (pushback or taxi), not a one-off jump in
                // speed while the simulator loads or places the aircraft.
                if (s.OnGround && s.GroundSpeedKt > 2.5)
                {
                    if (_movingSince is null) { _movingSince = now; _moveLat = s.HasPosition ? s.Lat : null; _moveLon = s.HasPosition ? s.Lon : null; }
                    var moved = _moveLat is not { } ml || _moveLon is not { } mo || !s.HasPosition || Metres(ml, mo, s.Lat, s.Lon) >= 4;
                    if (now - _movingSince >= TimeSpan.FromSeconds(3) && moved)
                    {
                        _movingSince = null;
                        Stage = Stage.TaxiOut;
                        return new SimEvent("gateout");
                    }
                }
                else _movingSince = null;
                break;

            case Stage.TaxiOut when !s.OnGround && s.GroundSpeedKt > 40:
                Stage = Stage.Airborne;
                return new SimEvent("takeoff");

            case Stage.Airborne:
                return AirborneOrLanding(s, now, clock);

            case Stage.TaxiIn when !s.OnGround && s.GroundSpeedKt > 40:
                // Airborne again after a landing was recorded (a long touch-and-go): the flight continues.
                _airSince ??= now;
                if (now - _airSince >= TimeSpan.FromSeconds(2))
                {
                    Stage = Stage.Airborne;
                    ClearTouchdown();
                    _airSince = null;
                    return new SimEvent("relaunch");
                }
                break;

            case Stage.TaxiIn:
                _airSince = null;
                // Parked = stopped with the brake set, or stopped with the engine shut down.
                if (s.OnGround && s.GroundSpeedKt < 1 && (s.ParkingBrake || !s.Engine1On))
                {
                    _stillSince ??= now;
                    var needed = s.Engine1On ? TimeSpan.FromSeconds(20) : TimeSpan.FromSeconds(8);
                    if (now - _stillSince >= needed)
                    {
                        Stage = Stage.Arrived;
                        return new SimEvent("gatein");
                    }
                }
                else
                {
                    _stillSince = null;
                }
                break;
        }
        return null;
    }

    private SimEvent? AirborneOrLanding(Sample s, DateTime now, DateTime clock)
    {
        if (s.OnGround)
        {
            _groundSince ??= now;
            if (_contactAt is null)
            {
                // First wheel contact: keep its numbers, they are the landing if it is confirmed.
                _contactSimFpm = double.IsFinite(s.TouchdownFpm) && Math.Abs(s.TouchdownFpm) >= 1 ? Math.Abs(s.TouchdownFpm) : null;
                _contactLastVs = double.IsFinite(_lastAirborneVs) ? Math.Max(0, -_lastAirborneVs) : null;
                _contactAt = now;
                _contactClock = clock;
                _contactRate = (int)Math.Round(SimRate(_contactSimFpm, _contactLastVs));
                _contactFromFrames = false;
                _contactTrack = _lastApproachTrack;
                if (s.HasPosition)
                {
                    _contactLat = s.Lat;
                    _contactLon = s.Lon;
                    _contactGs = s.GroundSpeedKt;
                    _contactIas = Finite(s.IasKt); _contactPitch = Finite(s.PitchDeg); _contactBank = Finite(s.BankDeg);
                    _contactPeakG = _peakG; _contactFlareFt = _flareFt;
                    _contactWindDeg = Finite(s.WindDirDeg); _contactWindKt = Finite(s.WindKt);
                }
            }
            // The frame-by-frame figure, when the link has it, is the landing rate: it can arrive a reading or two
            // after the wheels touched, so it is taken while the touchdown waits to be confirmed.
            if (!_contactFromFrames && double.IsFinite(s.FrameTouchdownFpm))
            {
                _contactRate = (int)Math.Round(s.FrameTouchdownFpm);
                _contactFromFrames = true;
                if (double.IsFinite(s.FrameTouchdownG)) _contactPeakG = Math.Max(_contactPeakG ?? s.FrameTouchdownG, s.FrameTouchdownG);
            }
            var settled = s.GroundSpeedKt < ConfirmBelowKt ||
                          (now - _groundSince >= ConfirmAfter && s.GroundSpeedKt < ConfirmAfterBelowKt);
            if (!settled) return null;

            Stage = Stage.TaxiIn;
            LandingRate = _contactRate;
            TouchdownNote = $"landing rate {_contactRate} fpm, " + (_contactFromFrames ? "measured frame by frame" : "from the simulator's touchdown value") +
                            $"; simulator's touchdown value {(_contactSimFpm is double sv ? $"{sv:0} fpm" : "none")}, last reading before touchdown {(_contactLastVs is double lv ? $"{lv:0} fpm" : "none")}";
            ApproachTrackDeg = _contactTrack;
            TouchdownLat = _contactLat;
            TouchdownLon = _contactLon;
            TouchdownGroundSpeedKt = _contactGs;
            TouchdownIasKt = _contactIas; TouchdownPitchDeg = _contactPitch; TouchdownBankDeg = _contactBank;
            TouchdownWindDeg = _contactWindDeg; TouchdownWindKt = _contactWindKt;
            TouchdownPeakG = _contactPeakG; TouchdownFlareFt = _contactFlareFt;
            _pitch50 = _flareFt = _peakG = null;
            RolloutEndLat = s.HasPosition ? s.Lat : null; RolloutEndLon = s.HasPosition ? s.Lon : null;
            TouchdownTime = _contactClock ?? clock;
            _contactAt = _groundSince = null;
            return new SimEvent("landing");
        }

        _groundSince = null;
        if (_contactAt is null) return null;

        // Off the ground again. A bounce stays low and keeps the first contact as the touchdown;
        // climbing away means it was a touch-and-go and the flight carries on.
        var lowBounce = double.IsFinite(s.AglFt) && s.AglFt < 50 &&
                        (!double.IsFinite(s.VerticalSpeedFpm) || s.VerticalSpeedFpm < 600) &&
                        now - _contactAt < TimeSpan.FromSeconds(15);
        if (lowBounce) return null;
        _contactAt = null;
        return new SimEvent("touchandgo");
    }

    // The landing rate without frame-by-frame data: the simulator's touchdown value, unless it is far higher than how
    // fast the aircraft was coming down a moment before (the value is measured against the ground's slope and can jump
    // when the gear compresses), then that reading. Without either, nothing better is known.
    internal static double SimRate(double? simFpm, double? lastVsFpm)
    {
        if (simFpm is not double sim) return lastVsFpm ?? 0;
        if (lastVsFpm is double vs && sim > vs * 1.6 + 150) return vs;
        return sim;
    }

    // Peak vertical G and the flare, from the last 50 ft before touchdown. The flare is the radio height where the nose
    // first rises 2 degrees above its attitude at 50 ft.
    private void TrackApproachEnd(Sample s)
    {
        if (Stage != Stage.Airborne || _contactAt is not null) return;
        var agl = s.AglFt;
        if (!double.IsFinite(agl)) return;
        if (agl >= 200) { _pitch50 = _flareFt = _peakG = null; return; }   // high up: start again (covers a go-around)
        if (agl >= 50) return;
        if (Finite(s.GForce) is double g) _peakG = Math.Max(_peakG ?? g, g);
        if (Finite(s.PitchDeg) is double pitch)
        {
            _pitch50 ??= pitch;
            if (_flareFt is null && pitch >= _pitch50.Value + 2) _flareFt = Math.Round(agl);
        }
    }

    // Puts the tracker back into a stage after the app restarts in the middle of a flight.
    public void Resume(Stage stage)
    {
        Stage = stage;
        _contactAt = _groundSince = _airSince = _contactClock = null;
        _stillSince = _movingSince = null;
    }

    private void ClearTouchdown()
    {
        LandingRate = null;
        TouchdownNote = null;
        TouchdownLat = TouchdownLon = TouchdownGroundSpeedKt = ApproachTrackDeg = null;
        TouchdownIasKt = TouchdownPitchDeg = TouchdownBankDeg = TouchdownWindDeg = TouchdownWindKt = RolloutEndLat = RolloutEndLon = null;
        TouchdownPeakG = TouchdownFlareFt = null;
        TouchdownTime = null;
        _contactAt = _groundSince = null;
    }

    public void Reset()
    {
        Stage = Stage.Parked;
        LandingRate = null;
        TouchdownNote = null;
        TouchdownLat = TouchdownLon = TouchdownGroundSpeedKt = ApproachTrackDeg = null;
        TouchdownIasKt = TouchdownPitchDeg = TouchdownBankDeg = TouchdownWindDeg = TouchdownWindKt = RolloutEndLat = RolloutEndLon = null;
        TouchdownPeakG = TouchdownFlareFt = null;
        _prevLat = _prevLon = _lastApproachTrack = null;
        _lastAirborneVs = double.NaN;
        _stillSince = _movingSince = null;
        _moveLat = _moveLon = null;
        TouchdownTime = null;
        _contactAt = _groundSince = _airSince = _contactClock = null;
    }

    private static double Metres(double lat1, double lon1, double lat2, double lon2)
    {
        var north = (lat2 - lat1) * 111195;
        var east = (lon2 - lon1) * 111195 * Math.Cos(lat1 * Math.PI / 180);
        return Math.Sqrt(north * north + east * east);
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
}
