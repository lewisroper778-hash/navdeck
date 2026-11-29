using System.Text.Json.Nodes;

namespace NavdeckEfb;

// Receipts for ground services and airport charges, added to the flight automatically.
//
// GSX services (pushback, boarding, deboarding, catering, de-icing) are read from GSX's own L:vars
// (FSDT_GSX_*_STATE, through FSUIPC7's WASM module). GSX reports each service as 1 available, 2 not available,
// 3 bypassed, 4 requested, 5 being performed and 6 completed. A receipt is written when a service that was
// requested or under way during this session reaches "completed", so services finished before the EFB started
// are not charged twice. Fuel keeps its own receipt from the fuel quantity (see FlightEngine.Refuelling).
//
// Airport charges (landing fee, passenger charges, ground handling and en-route navigation charges) are added
// once per flight when the aircraft is on blocks, worked out from the SimBrief plan with the rates in Settings.
internal static class GroundCharges
{
    public static readonly (string LVar, string Service)[] GsxServices =
    {
        ("FSDT_GSX_DEPARTURE_STATE", "Pushback"),
        ("FSDT_GSX_BOARDING_STATE", "Boarding"),
        ("FSDT_GSX_DEBOARDING_STATE", "Deboarding"),
        ("FSDT_GSX_CATERING_STATE", "Catering"),
        ("FSDT_GSX_DEICING_STATE", "De-icing"),
    };

    // Default rates in the receipt currency. Each can be changed in Settings > Ground charges.
    public static readonly Dictionary<string, double> Defaults = new()
    {
        ["pushback"] = 500,           // per pushback
        ["boardingPerPax"] = 5.0,     // per passenger boarded
        ["deboardingPerPax"] = 4.0,   // per passenger deboarded
        ["cateringPerPax"] = 14.0,     // per passenger
        ["deicing"] = 3500,           // per de-icing
        ["landingPerTonne"] = 15.0,    // landing fee per tonne of maximum take-off weight
        ["paxCharge"] = 25.0,         // passenger service charge per departing passenger
        ["handlingPerTonne"] = 18.0,   // ground handling per tonne of maximum take-off weight
        ["navUnitRate"] = 95.0,       // en-route charge unit rate: per 100 km x sqrt(MTOW t / 50)
    };

    // Size class of the aircraft, from its maximum take-off weight (or ICAO type when the plan has no weights).
    // Flat and per-passenger service prices are multiplied by the class factor: a 747 pushback costs more than an ATR's.
    public static readonly (string Name, double Factor, double CateringFactor)[] Classes =
    {
        ("turboprop / light", 0.5, 0.6),
        ("regional jet", 0.75, 0.8),
        ("narrow-body", 1.0, 1.0),
        ("wide-body", 2.0, 2.2),
        ("very large", 3.0, 2.6),
    };

    public static int SizeClass(JsonObject f)
    {
        var type = J.Str(f["type"]).ToUpperInvariant();
        if (type.StartsWith("A38") || type.StartsWith("B74")) return 4;
        if (MtowTonnes(f) is { } t) return t < 25 ? 0 : t < 52 ? 1 : t < 110 ? 2 : t < 400 ? 3 : 4;
        if (type.StartsWith("AT") || type.StartsWith("DH8") || type.StartsWith("C") && !type.StartsWith("CRJ") || type.StartsWith("PC") || type.StartsWith("BE") || type.StartsWith("TBM")) return 0;
        if (type.StartsWith("CRJ") || type.StartsWith("E1") || type.StartsWith("E2") || type.StartsWith("E7") || type.StartsWith("BCS1") || type.StartsWith("B46") || type.StartsWith("RJ")) return 1;
        if (type.StartsWith("A30") || type == "A310" || type.StartsWith("A33") || type.StartsWith("A34") || type.StartsWith("A35")
            || type.StartsWith("B76") || type.StartsWith("B77") || type.StartsWith("B78") || type.StartsWith("MD11")) return 3;
        return 2;
    }

    public static double Rate(JsonObject settings, string key) =>
        J.Num(settings["charges"]?[key]) is { } v && v >= 0 ? v : Defaults[key];

    public static int Passengers(JsonObject f) =>
        (int)(J.Num(f["load"]?["final"]?["pax"]) ?? J.Num(f["plan"]?["pax"]) ?? 0);

    public static double? MtowTonnes(JsonObject f) =>
        (J.Num(f["plan"]?["maxTow"]) ?? J.Num(f["plan"]?["estTow"])) is { } kg && kg > 0 ? kg / 1000 : null;

    // The receipt for one GSX service, or null when it costs nothing.
    public static JsonObject? ServiceReceipt(string service, JsonObject f, JsonObject settings, DateTime now)
    {
        var pax = Passengers(f);
        var size = Classes[SizeClass(f)];
        var (amount, text) = service switch
        {
            "Pushback" => (Rate(settings, "pushback") * size.Factor, $"Pushback at {Airport(f, departure: true)}"),
            "Boarding" => (pax * Rate(settings, "boardingPerPax") * size.Factor, $"{pax} passengers boarded at {Airport(f, departure: true)}"),
            "Deboarding" => (pax * Rate(settings, "deboardingPerPax") * size.Factor, $"{pax} passengers deboarded at {Airport(f, departure: false)}"),
            "Catering" => (pax * Rate(settings, "cateringPerPax") * size.CateringFactor, $"Catering for {pax} passengers"),
            "De-icing" => (Rate(settings, "deicing") * size.Factor, $"De-icing at {Airport(f, departure: true)}"),
            _ => (0.0, service),
        };
        return amount > 0 ? Receipt(service, $"{text} (GSX, {size.Name})", amount, settings, now) : null;
    }

    // Airport and navigation charges for the whole flight.
    public static List<JsonObject> AirportCharges(JsonObject f, JsonObject settings, DateTime now)
    {
        var list = new List<JsonObject>();
        var pax = Passengers(f);
        var mtow = MtowTonnes(f);
        var arr = Airport(f, departure: false);
        var dep = Airport(f, departure: true);
        if (mtow is { } t)
        {
            list.Add(Receipt("Landing fee", $"{arr}, {t:N1} t MTOW", Math.Round(t * Rate(settings, "landingPerTonne"), 2), settings, now));
            list.Add(Receipt("Ground handling", $"Turnaround at {arr}, {t:N1} t MTOW ({Classes[SizeClass(f)].Name})", Math.Round(t * Rate(settings, "handlingPerTonne"), 2), settings, now));
            if (J.Num(f["distanceNm"]) is { } nm && nm > 0)
            {
                var km = nm * 1.852;
                var amount = km / 100 * Math.Sqrt(t / 50) * Rate(settings, "navUnitRate");
                list.Add(Receipt("Navigation charges", $"En-route {dep}-{arr}, {km:N0} km", Math.Round(amount, 2), settings, now));
            }
        }
        if (pax > 0)
            list.Add(Receipt("Passenger charges", $"{pax} departing passengers at {dep}", Math.Round(pax * Rate(settings, "paxCharge"), 2), settings, now));
        return list.Where(r => (J.Num(r["amount"]) ?? 0) > 0).ToList();
    }

    private static string Airport(JsonObject f, bool departure) =>
        departure ? (J.Str(f["dep"]) is { Length: > 0 } d ? d : "departure")
                  : (J.Str(f["diversion"]?["to"]) is { Length: > 0 } dv ? dv : J.Str(f["arr"]) is { Length: > 0 } a ? a : "arrival");

    private static JsonObject Receipt(string type, string text, double amount, JsonObject settings, DateTime now) => new()
    {
        ["id"] = Guid.NewGuid().ToString("N")[..10],
        ["time"] = J.Iso(now),
        ["type"] = type,
        ["text"] = text,
        ["amount"] = Math.Round(amount, 2),
        ["currency"] = J.Str(settings["currency"]) is { Length: > 0 } c ? c : "EUR",
        ["auto"] = true,
    };
}

// Follows GSX service states between reads and reports services that have just been completed.
internal sealed class GsxServiceWatch
{
    private readonly Dictionary<string, int> _last = new();
    private readonly HashSet<string> _underway = new();

    public List<string> Update(IReadOnlyDictionary<string, double> states)
    {
        var done = new List<string>();
        foreach (var (lvar, service) in GroundCharges.GsxServices)
        {
            if (!states.TryGetValue(lvar, out var raw)) continue;
            var state = (int)Math.Round(raw);
            if (state is 4 or 5) _underway.Add(lvar);
            if (state == 6 && _underway.Remove(lvar) && _last.GetValueOrDefault(lvar) != 6) done.Add(service);
            _last[lvar] = state;
        }
        return done;
    }
}
