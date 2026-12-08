using System.Text.Json.Nodes;

namespace NavdeckEfb;

// Records the final approach (below 2,500 ft above the ground) and, at touchdown, works out how it was flown:
// speed, sink rate and height against a 3° glidepath to the touchdown point, with stable-approach gates at
// 1,000 ft and 500 ft. The result is stored in the flight document as "approach".
internal sealed class ApproachMonitor
{
    private const double FtPerNmOn3Deg = 318.0;
    private readonly List<P> _points = new();
    private DateTime _lastAt;

    private readonly record struct P(DateTime At, double Lat, double Lon, double Agl, double Ias, double Vs, bool? Gear);

    public int Count => _points.Count;

    public void Reset() => _points.Clear();

    // Called with every sample while airborne. A climb back above 2,500 ft (go-around, missed approach) starts again.
    public void Add(Sample s, DateTime now)
    {
        var agl = s.AglFt;
        if (!s.HasPosition || !double.IsFinite(agl)) return;
        if (agl > 2500)
        {
            if (_points.Count > 0) _points.Clear();
            return;
        }
        if (_points.Count > 0 && (now - _lastAt).TotalMilliseconds < 900 && now >= _lastAt) return;
        _lastAt = now;
        _points.Add(new P(now, s.Lat, s.Lon, agl, s.IasKt, s.VerticalSpeedFpm, s.GearDown));
        if (_points.Count > 1200) _points.RemoveAt(0);
    }

    // A go-around or touch-and-go: the approach being recorded did not end in this landing.
    public void Restart() => _points.Clear();

    public JsonObject? Analyse(double tdLat, double tdLon)
    {
        var pts = _points.Where(p => p.Agl <= 2000).ToList();
        if (pts.Count < 10) return null;

        // Target approach speed: the average speed from 300 ft down to 50 ft.
        var finalSeg = pts.Where(p => p.Agl is <= 300 and >= 50 && double.IsFinite(p.Ias) && p.Ias > 40).ToList();
        double? vapp = finalSeg.Count >= 3 ? Math.Round(finalSeg.Average(p => p.Ias)) : null;

        var profile = new JsonArray();
        var step = Math.Max(1, pts.Count / 150);
        for (var i = 0; i < pts.Count; i += step)
        {
            var p = pts[i];
            var d = FlightEngine.Nm(p.Lat, p.Lon, tdLat, tdLon);
            profile.Add(new JsonArray(Math.Round(d, 2), Math.Round(p.Agl), R(p.Ias), R(p.Vs), Math.Round(d * FtPerNmOn3Deg)));
        }

        JsonObject? Gate(double h)
        {
            var idx = pts.FindIndex(p => p.Agl <= h);
            if (idx < 0) return null;
            var p = pts[idx];
            if (idx == 0 && pts[0].Agl < h - 150) return null;     // joined the approach below the gate
            var d = FlightEngine.Nm(p.Lat, p.Lon, tdLat, tdLon);
            var ideal = d * FtPerNmOn3Deg;
            var dev = p.Agl - ideal;
            var allowed = Math.Max(60, ideal * 0.25);
            var reasons = new JsonArray();
            if (double.IsFinite(p.Vs) && p.Vs < -1000) reasons.Add($"sink rate {Math.Abs(p.Vs):0} fpm");
            if (vapp is { } v && double.IsFinite(p.Ias) && p.Ias > 40)
            {
                if (p.Ias > v + 20) reasons.Add($"fast, {p.Ias - v:0} kt above approach speed");
                else if (p.Ias < v - 5) reasons.Add($"slow, {v - p.Ias:0} kt below approach speed");
            }
            if (Math.Abs(dev) > allowed) reasons.Add(dev > 0 ? $"high, {dev:0} ft above the glidepath" : $"low, {-dev:0} ft below the glidepath");
            if (p.Gear == false) reasons.Add("gear not down");
            return new JsonObject
            {
                ["ft"] = h,
                ["ias"] = R(p.Ias),
                ["vs"] = R(p.Vs),
                ["distNm"] = Math.Round(d, 2),
                ["devFt"] = Math.Round(dev),
                ["stable"] = reasons.Count == 0,
                ["reasons"] = reasons,
            };
        }

        var g1000 = Gate(1000);
        var g500 = Gate(500);
        var maxSink = pts.Where(p => p.Agl <= 1000 && double.IsFinite(p.Vs)).Select(p => -p.Vs).DefaultIfEmpty(0).Max();
        var devs = pts.Where(p => p.Agl is <= 1500 and >= 100)
            .Select(p => Math.Abs(p.Agl - FlightEngine.Nm(p.Lat, p.Lon, tdLat, tdLon) * FtPerNmOn3Deg)).ToList();
        var ias = pts.Where(p => p.Agl <= 1000 && double.IsFinite(p.Ias) && p.Ias > 40).Select(p => p.Ias).ToList();

        var stable = (g1000?["stable"]?.GetValue<bool>() ?? true) && (g500?["stable"]?.GetValue<bool>() ?? true);
        var score = 100.0;
        if (g1000 is { } a && !a["stable"]!.GetValue<bool>()) score -= 20;
        if (g500 is { } b && !b["stable"]!.GetValue<bool>()) score -= 30;
        if (devs.Count > 0) score -= Math.Min(25, devs.Average() / 10);
        if (maxSink > 1000) score -= Math.Min(15, (maxSink - 1000) / 40);
        if (ias.Count > 2) score -= Math.Min(10, (ias.Max() - ias.Min()) / 3);

        return new JsonObject
        {
            ["vapp"] = vapp,
            ["stable"] = stable,
            ["score"] = Math.Max(0, Math.Round(score)),
            ["gates"] = new JsonArray(g1000, g500),
            ["maxSinkFpm"] = Math.Round(maxSink),
            ["avgDevFt"] = devs.Count > 0 ? Math.Round(devs.Average()) : null,
            ["speedRangeKt"] = ias.Count > 2 ? Math.Round(ias.Max() - ias.Min()) : null,
            ["profile"] = profile,
        };
    }

    private static JsonNode? R(double v) => double.IsFinite(v) ? Math.Round(v) : null;
}
