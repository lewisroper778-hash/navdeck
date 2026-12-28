namespace NavdeckEfb;

// Catches the exact moment the wheels touch, from the data the simulator sends on every frame near the ground,
// and works out the landing rate the way landing-rate tools do: how fast the aircraft was coming down in the last
// frame before the wheels touched. The simulator's own touchdown value (PLANE TOUCHDOWN NORMAL VELOCITY) can be
// far higher than that, so it is only kept to compare with.
//
// Only the first contact after the aircraft was more than ArmAboveFt above the ground counts: a bounce keeps the
// first touchdown, a touch-and-go climbs away and starts again, and a value from an earlier landing can never be used.
internal sealed class TouchdownCapture
{
    public const double ArmAboveFt = 30;
    public const int PeakGFrames = 45;         // about a second at 45 fps: the touchdown G is the peak just after contact

    private bool _armed, _lastAirborne;
    private double _lastAirVs = double.NaN;
    private int _sinceContact = -1;

    public double ContactFpm { get; private set; } = double.NaN;   // positive = coming down
    public double ContactPeakG { get; private set; } = double.NaN;
    public long Frames { get; private set; }

    // A new landing can come: forget the last one. Called when the aircraft is well above the ground.
    public void Arm()
    {
        if (_armed && !double.IsFinite(ContactFpm)) return;
        _armed = true;
        ContactFpm = ContactPeakG = double.NaN;
        _sinceContact = -1;
    }

    // Frames stopped (the simulator stopped sending them): the next frame cannot follow on from the last one.
    public void Gap()
    {
        _lastAirborne = false;
        _lastAirVs = double.NaN;
    }

    public void Frame(bool onGround, double vsFpm, double radioFt, double g)
    {
        Frames++;
        if (!onGround)
        {
            if (double.IsFinite(radioFt) && radioFt > ArmAboveFt) Arm();
            _lastAirborne = true;
            _lastAirVs = vsFpm;
            if (_sinceContact >= 0) _sinceContact = -1;     // bounced: the peak G of the first contact is kept
            return;
        }

        if (_lastAirborne && _armed && !double.IsFinite(ContactFpm) && double.IsFinite(_lastAirVs))
        {
            // the wheels touched on this frame: the rate is from the frame just before
            ContactFpm = Math.Max(0, -_lastAirVs);
            ContactPeakG = double.IsFinite(g) ? g : double.NaN;
            _sinceContact = 0;
        }
        else if (_sinceContact >= 0 && _sinceContact < PeakGFrames)
        {
            _sinceContact++;
            if (double.IsFinite(g)) ContactPeakG = double.IsFinite(ContactPeakG) ? Math.Max(ContactPeakG, g) : g;
        }
        _lastAirborne = false;
        _lastAirVs = double.NaN;
    }
}
