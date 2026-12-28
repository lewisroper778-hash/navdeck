using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace NavdeckEfb;

// Holds the shared documents (flight, settings, library), saves them to disk and pushes every change
// to all connected screens (the Windows window and any tablets).
internal sealed class Store : IDisposable
{
    public readonly object Gate = new();
    private readonly string _dir, _flightsDir;
    private readonly HashSet<string> _dirty = [];
    private readonly List<Channel<string>> _clients = [];
    private readonly System.Threading.Timer _saveTimer;

    public JsonObject Flight { get; private set; }
    public JsonObject Settings { get; private set; }
    public JsonObject Library { get; private set; }
    public JsonObject Safety { get; private set; }
    public JsonArray History { get; private set; } = new JsonArray();
    public string LibraryDir { get; }
    public string DataDir => _dir;

    public Store(string? dir = null)
    {
        _dir = dir ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "NAVDECK EFB");
        _flightsDir = Path.Combine(_dir, "flights");
        LibraryDir = Path.Combine(_dir, "library");
        Directory.CreateDirectory(_flightsDir);
        Directory.CreateDirectory(Path.Combine(LibraryDir, "docs"));
        SeedManuals(Path.Combine(AppContext.BaseDirectory, "manuals"));

        Flight = Load("flight") ?? NewFlight();
        Settings = Load("settings") ?? new JsonObject();
        Library = Load("library") ?? new JsonObject();
        Safety = Load("safety") ?? new JsonObject();
        if (Safety["reports"] is not JsonObject) Safety["reports"] = new JsonObject();
        LoadHistory();
        _saveTimer = new System.Threading.Timer(_ => Flush(), null, 2000, 2000);
    }

    // Copies the bundled NAVDECK QRH and FCOM PDFs into the Documents library. Each file is copied once:
    // a pilot who deletes one does not get it back, and new manuals from an update are added.
    public int SeedManuals(string source)
    {
        if (!Directory.Exists(source)) return 0;
        var docs = Path.Combine(LibraryDir, "docs");
        var record = Path.Combine(LibraryDir, "manuals-added.txt");
        var done = new HashSet<string>(File.Exists(record) ? File.ReadAllLines(record) : Array.Empty<string>(), StringComparer.OrdinalIgnoreCase);
        var added = new List<string>();
        foreach (var file in Directory.EnumerateFiles(source, "*.pdf", SearchOption.AllDirectories))
        {
            var rel = Path.GetRelativePath(source, file).Replace('\\', '/');
            if (done.Contains(rel)) continue;
            try
            {
                var target = Path.Combine(docs, rel.Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                if (!File.Exists(target)) File.Copy(file, target);
                added.Add(rel);
            }
            catch (IOException)
            {
                // Try again next start.
            }
        }
        if (added.Count > 0) File.AppendAllLines(record, added);
        return added.Count;
    }

    public static JsonObject NewFlight() => new()
    {
        ["id"] = Guid.NewGuid().ToString("N")[..12],
        ["created"] = DateTime.UtcNow.ToString("o"),
        ["times"] = new JsonObject(),
        ["fuel"] = new JsonObject(),
        ["navlog"] = new JsonArray(),
        ["goArounds"] = new JsonArray(),
        ["faults"] = new JsonArray(),
        ["fuelChecks"] = new JsonArray(),
        ["crew"] = new JsonArray(),
        ["safety"] = new JsonArray(),
        ["movement"] = new JsonArray(),
        ["occ"] = new JsonObject { ["messages"] = new JsonObject(), ["turnaround"] = new JsonObject(), ["delays"] = new JsonArray() },
        ["gsx"] = new JsonObject { ["receipts"] = new JsonArray() },
    };

    private JsonObject? Load(string name)
    {
        try
        {
            var path = Path.Combine(_dir, name + ".json");
            return File.Exists(path) ? JsonNode.Parse(File.ReadAllText(path)) as JsonObject : null;
        }
        catch (Exception)
        {
            return null;
        }
    }

    private JsonObject Doc(string name) => name switch
    {
        "flight" => Flight,
        "settings" => Settings,
        "library" => Library,
        "safety" => Safety,
        _ => throw new ArgumentException("Unknown document " + name),
    };

    // ---------------------------------------------------------------- changes

    public void ApplyOps(string doc, JsonArray ops)
    {
        lock (Gate)
        {
            var root = Doc(doc);
            foreach (var op in ops)
                if (op is JsonObject o && (doc != "safety" || SafetyOpAllowed(o))) Apply(root, o);
            Touch(doc);
            if (doc == "settings" && Flight["closed"] is null && EnsurePic(Flight)) Touch("flight");
        }
    }

    // Call inside lock (Gate) after changing a document.
    public void Touch(string doc)
    {
        _dirty.Add(doc);
        Broadcast(new JsonObject { ["t"] = "doc", ["doc"] = doc, ["d"] = Doc(doc).DeepClone() });
    }

    // The pilot's own name (asked for on first start) is the PIC on every sector. Call inside lock (Gate).
    public bool EnsurePic(JsonObject f)
    {
        var name = J.Str(Settings["picName"]).Trim();
        if (name.Length == 0) return false;
        if (f["crew"] is not JsonArray crew) f["crew"] = crew = new JsonArray();
        var pic = crew.OfType<JsonObject>().FirstOrDefault(c => J.Str(c["role"]) == "PIC");
        if (pic is null)
        {
            crew.Insert(0, new JsonObject { ["role"] = "PIC", ["name"] = name });
            return true;
        }
        if (J.Str(pic["name"]) == name) return false;
        pic["name"] = name;
        return true;
    }

    // Adds an aircraft fault (automatic or reported by the pilot) to the current flight. Call inside lock (Gate).
    public JsonObject AddFault(JsonObject fault, DateTime now)
    {
        if (Flight["faults"] is not JsonArray list) Flight["faults"] = list = new JsonArray();
        fault["id"] = Guid.NewGuid().ToString("N")[..10];
        fault["time"] = J.Iso(now);
        fault["flightId"] = J.Str(Flight["id"]);
        fault["flightNo"] = J.Str(Flight["flightNo"]) is { Length: > 0 } n ? n : J.Str(Flight["callsign"]);
        fault["route"] = $"{J.Str(Flight["dep"])}-{J.Str(Flight["arr"])}";
        fault["type"] = string.Join(" ", new[] { J.Str(Flight["type"]), J.Str(Flight["reg"]) }.Where(x => x.Length > 0));
        fault["pilot"] = J.Str(Settings["picName"]);
        list.Add(fault);
        Touch("flight");
        return (JsonObject)fault.DeepClone();
    }

    public void MarkFault(string id, string state)
    {
        lock (Gate)
        {
            if (Flight["faults"] is not JsonArray list) return;
            foreach (var x in list.OfType<JsonObject>())
                if (J.Str(x["id"]) == id) { x["discord"] = state; Touch("flight"); }
        }
    }

    public void ReplaceFlight(JsonObject flight)
    {
        lock (Gate)
        {
            Flight = flight;
            foreach (var (key, value) in NewFlight())
                if (Flight[key] is null && key != "id" && key != "created") Flight[key] = value?.DeepClone();
            if (Flight["id"] is null) Flight["id"] = Guid.NewGuid().ToString("N")[..12];
            EnsurePic(Flight);
            Touch("flight");
        }
    }

    private static void Apply(JsonNode root, JsonObject op)
    {
        if (op["path"] is not JsonArray path || path.Count == 0) return;
        var kind = op["op"]?.GetValue<string>() ?? "set";
        var node = root;
        for (var i = 0; i < path.Count - 1; i++)
        {
            var child = Get(node, path[i]!);
            if (child is not JsonObject && child is not JsonArray)
            {
                child = path[i + 1]!.GetValueKind() == JsonValueKind.Number ? new JsonArray() : new JsonObject();
                Set(node, path[i]!, child);
            }
            node = child;
        }
        var last = path[^1]!;
        switch (kind)
        {
            case "set":
                Set(node, last, op["value"]?.DeepClone());
                break;
            case "push":
                if (Get(node, last) is not JsonArray list)
                {
                    list = new JsonArray();
                    Set(node, last, list);
                }
                list.Add(op["value"]?.DeepClone());
                break;
            case "del":
                if (node is JsonArray arr && last.GetValueKind() == JsonValueKind.Number)
                {
                    var index = last.GetValue<int>();
                    if (index >= 0 && index < arr.Count) arr.RemoveAt(index);
                }
                else if (node is JsonObject obj) obj.Remove(Key(last));
                break;
        }
    }

    private static string Key(JsonNode key) =>
        key.GetValueKind() == JsonValueKind.Number ? key.GetValue<int>().ToString() : key.GetValue<string>();

    private static JsonNode? Get(JsonNode node, JsonNode key)
    {
        if (node is JsonArray arr)
        {
            if (key.GetValueKind() != JsonValueKind.Number) return null;
            var i = key.GetValue<int>();
            return i >= 0 && i < arr.Count ? arr[i] : null;
        }
        return node is JsonObject obj ? obj[Key(key)] : null;
    }

    private static void Set(JsonNode node, JsonNode key, JsonNode? value)
    {
        if (node is JsonArray arr)
        {
            if (key.GetValueKind() != JsonValueKind.Number) return;
            var i = key.GetValue<int>();
            if (i < 0 || i > 100000) return;
            while (arr.Count <= i) arr.Add(null);
            arr[i] = value;
        }
        else if (node is JsonObject obj) obj[Key(key)] = value;
    }

    // ---------------------------------------------------------------- live updates to the screens

    public Channel<string> Subscribe()
    {
        var channel = Channel.CreateBounded<string>(new BoundedChannelOptions(300) { FullMode = BoundedChannelFullMode.DropOldest });
        lock (_clients) _clients.Add(channel);
        return channel;
    }

    public void Unsubscribe(Channel<string> channel)
    {
        lock (_clients) _clients.Remove(channel);
    }

    public void Broadcast(JsonObject message)
    {
        var text = message.ToJsonString();
        lock (_clients)
            foreach (var c in _clients) c.Writer.TryWrite(text);
    }

    public void Notify(string title, string text, string kind = "info") =>
        Broadcast(new JsonObject { ["t"] = "notify", ["d"] = new JsonObject { ["title"] = title, ["text"] = text, ["kind"] = kind } });

    // ---------------------------------------------------------------- logbook of closed flights

    private void LoadHistory()
    {
        var items = new List<JsonObject>();
        foreach (var file in Directory.EnumerateFiles(_flightsDir, "*.json"))
        {
            try
            {
                if (JsonNode.Parse(File.ReadAllText(file)) is JsonObject f) items.Add(Summary(f));
            }
            catch (Exception)
            {
                // A damaged file must never stop the app opening.
            }
        }
        items.Sort((a, b) => string.CompareOrdinal(b["date"]?.GetValue<string>() ?? "", a["date"]?.GetValue<string>() ?? ""));
        History = new JsonArray(items.ToArray<JsonNode>());
    }

    private static JsonObject Summary(JsonObject f)
    {
        var t = f["times"] as JsonObject;
        var fu = f["fuel"] as JsonObject;
        double? block = J.Time(t?["out"]) is { } o && J.Time(t?["in"]) is { } i ? (i - o).TotalMilliseconds : null;
        double? burn = J.Num(fu?["out"]) is { } a && J.Num(fu?["in"]) is { } b ? a - b : null;
        return new JsonObject
        {
            ["id"] = J.Str(f["id"]),
            ["date"] = J.Str(t?["out"]) is { Length: > 0 } d ? d : J.Str(f["created"]),
            ["flightNo"] = J.Str(f["flightNo"]) is { Length: > 0 } n ? n : J.Str(f["callsign"]),
            ["dep"] = J.Str(f["dep"]),
            ["arr"] = f["diversion"] is JsonObject dv ? J.Str(dv["to"]) : J.Str(f["arr"]),
            ["type"] = J.Str(f["type"]),
            ["blockMs"] = block,
            ["rate"] = J.Num((f["landing"] as JsonObject)?["rate"]),
            ["burnKg"] = burn,
            // career stats (Pilot page)
            ["airMs"] = J.Time(t?["off"]) is { } off && J.Time(t?["on"]) is { } on ? (on - off).TotalMilliseconds : null,
            ["distanceNm"] = J.Num(f["distanceNm"]),
            ["arrFuelDiffKg"] = J.Num(fu?["in"]) is { } fin && J.Num(fu?["planLanding"]) is { } pl ? fin - pl : null,
            ["planTripKg"] = J.Num(fu?["planTrip"]),
            ["goArounds"] = (f["goArounds"] as JsonArray)?.Count ?? 0,
            ["diverted"] = f["diversion"] is JsonObject,
            ["airline"] = J.Str(f["airline"]),
            ["reg"] = J.Str(f["reg"]),
            ["pic"] = J.Str((f["closed"] as JsonObject)?["name"]),
            ["runway"] = J.Str((f["landing"] as JsonObject)?["runway"]),
            ["safety"] = (f["safety"] as JsonArray)?.Count ?? 0,
            // V2: passenger score, economics, punctuality and approach (saved with the flight when it is signed)
            ["paxStars"] = J.Num(f["scores"]?["paxStars"]),
            ["revenue"] = J.Num(f["scores"]?["revenue"]),
            ["profit"] = J.Num(f["scores"]?["profit"]),
            ["currency"] = J.Str(f["scores"]?["currency"]),
            ["depDelayMin"] = J.Num(f["scores"]?["depDelayMin"]),
            ["arrDelayMin"] = J.Num(f["scores"]?["arrDelayMin"]),
            ["delayCodes"] = f["scores"]?["delayCodes"] is JsonArray dc ? dc.DeepClone() : null,
            ["approachScore"] = J.Num(f["approach"]?["score"]),
            ["stable"] = f["approach"] is JsonObject ap ? (JsonNode)J.Bool(ap["stable"], true) : null,
            ["imported"] = J.Bool(f["imported"], false),
            ["crashed"] = f["crash"] is JsonObject,
            ["source"] = J.Str(f["source"]),
        };
    }

    // Archives the current flight. Returns an error message, or null when it was closed.
    public string? CloseFlight()
    {
        lock (Gate)
        {
            if (Flight["closed"] is not JsonObject closed || J.Str(closed["signature"]).Length == 0)
                return "The flight must be signed first.";
            if (Flight["goArounds"] is JsonArray ga && ga.Any(g => J.Str((g as JsonObject)?["reason"]).Length == 0))
                return "Enter the reason for every go-around first.";
            if (J.Str(Flight["flaps"]?["takeoff"]).Length == 0 || J.Str(Flight["flaps"]?["landing"]).Length == 0)
                return "Enter the takeoff and landing flap settings first.";
            var notFiled = RequiredSafety(Flight).Where(r => !r.Closed).ToList();
            if (notFiled.Count > 0)
                return "Complete and close the required safety report first: " + string.Join("; ", notFiled.Select(r => $"{r.Name} ({r.Why})")) + ".";

            var id = SafeId(J.Str(Flight["id"]));
            WriteAtomic(Path.Combine(_flightsDir, id + ".json"), Flight.ToJsonString());
            for (var i = History.Count - 1; i >= 0; i--)
                if (J.Str((History[i] as JsonObject)?["id"]) == id) History.RemoveAt(i);
            History.Insert(0, Summary(Flight));
            _dirty.Add("flight");
            Broadcast(new JsonObject { ["t"] = "history", ["d"] = History.DeepClone() });
            return null;
        }
    }

    // ---------------------------------------------------------------- safety reports
    // Reports live in safety.json, apart from the flight, so they stay open across flights until closed.
    // A closed report is locked: no more edits, and it cannot be deleted.

    private JsonObject SafetyReports => (JsonObject)Safety["reports"]!;

    public double HardLandingFpm => J.Num(Settings["hardLandingFpm"]) is { } v && v > 0 ? v : 600;
    public double MinLandingFuelKg => J.Num(Settings["minLandingFuelKg"]) is { } v && v > 0 ? v : 1500;

    // The landing fuel below which a fuel event report is needed, or null when the rule does not apply.
    // Airliners (3 x the minimum or more on board at off-blocks, 4,500 kg by default) use the minimum from Settings.
    // Light aircraft (general aviation, small turboprops) never carry that much, so they only need a report when
    // they land below the SimBrief planned final reserve. Same rule as lowFuelLimit() in web/js/safety-types.js.
    public (double Kg, string Text)? LowFuelLimit(JsonObject f)
    {
        var fuel = f["fuel"] as JsonObject;
        var departure = J.Num(fuel?["out"]) ?? J.Num(fuel?["planRamp"]);
        if (departure is null || departure >= MinLandingFuelKg * 3)
            return (MinLandingFuelKg, $"the {MinLandingFuelKg:N0} kg minimum");
        if (J.Num(fuel?["planReserve"]) is { } reserve && reserve > 0)
            return (reserve, $"the planned final reserve of {reserve:N0} kg");
        return null;
    }

    public sealed record RequiredReport(string Type, string Name, string Why, bool Closed);

    // Safety reports a flight must have (filed and closed) before it can be signed and closed:
    // any go-around or touch-and-go, a hard landing, or landing with less than the minimum fuel.
    // Same rules as requiredReports() in web/js/safety-types.js. Call inside lock (Gate).
    // The touchdown zone drawn by the touchdown plotter: the first 3,000 ft of the runway (or all of it, if shorter),
    // across the full width. Why a touchdown fell outside it, or null. Same rule as touchdownZoneMiss() in safety-types.js.
    public static string? TouchdownZoneMiss(JsonObject f)
    {
        if (f["landing"] is not JsonObject l || J.Num(l["distFt"]) is not { } dist || J.Str(l["runway"]).Length == 0) return null;
        var zone = Math.Min(3000, Math.Max(1000, J.Num(l["lengthFt"]) ?? 3000));
        var half = Math.Max(60, J.Num(l["widthFt"]) is { } w && w > 0 ? w : 150) / 2;
        static string Ft(double v) => $"{Math.Abs(Math.Round(v)):N0} ft";
        if (dist < 0) return $"touched down {Ft(dist)} short of the threshold";
        if (dist > zone) return $"touched down {Ft(dist)} from the threshold, {Ft(dist - zone)} beyond the touchdown zone";
        if (J.Num(l["offsetFt"]) is { } off && Math.Abs(off) > half) return $"touched down {Ft(off)} {(off > 0 ? "right" : "left")} of the centreline, off the runway edge";
        return null;
    }

    public List<RequiredReport> RequiredSafety(JsonObject f)
    {
        var need = new List<(string Type, string Name, string Why)>();
        // 3.1: a crash (the simulator's crash flag, or a touchdown that destroyed the aircraft) needs a hull loss report
        if (f["crash"] is JsonObject crash)
            need.Add(("crash", "Accident, hull loss", J.Str(crash["reason"]) is { Length: > 0 } why ? why.ToLowerInvariant() : "the aircraft was destroyed"));
        if (f["goArounds"] is JsonArray ga && ga.Count > 0)
            need.Add(("unstable", "Unstable approach / go-around", ga.Count == 1 ? "go-around detected" : $"{ga.Count} go-arounds detected"));
        if (J.Num(f["landing"]?["rate"]) is { } rate && rate >= HardLandingFpm)
            need.Add(("hardlanding", "Hard landing / tailstrike", $"landing rate {rate:0} fpm"));
        if (TouchdownZoneMiss(f) is { } tdz)
            need.Add(("tdz", "Touchdown outside the zone", tdz));
        if (f["diversion"] is JsonObject dv)
            need.Add(("diversion", "Diversion", $"diverted to {(J.Str(dv["to"]) is { Length: > 0 } to ? to : "another airport")}"));
        if (J.Num(f["fuel"]?["on"]) is { } fob && LowFuelLimit(f) is { } limit && fob < limit.Kg)
            need.Add(("fuel", "Fuel event", $"landed with {fob:N0} kg, below {limit.Text}"));
        var id = J.Str(f["id"]);
        var mine = SafetyReports.Select(kv => kv.Value as JsonObject).Where(r => r is not null && J.Str(r["flight"]?["id"]) == id).ToList();
        return need.Select(n => new RequiredReport(n.Type, n.Name, n.Why,
            mine.Any(r => J.Str(r!["type"]) == n.Type && J.Str(r["status"]) == "closed"))).ToList();
    }

    private bool SafetyOpAllowed(JsonObject op)
    {
        if (op["path"] is not JsonArray path || path.Count < 2 || J.Str(path[0]) != "reports") return false;
        var report = SafetyReports[J.Str(path[1])] as JsonObject;
        if (report is null) return false;                                   // reports are opened through OpenSafety
        // a submitted report is locked, except for the safety team's review (3.1)
        if (J.Str(report["status"]) == "closed") return path.Count >= 3 && J.Str(path[2]) == "review" && J.Str(op["op"]) == "set";
        if (path.Count == 2) return J.Str(op["op"]) == "del";               // only whole-report delete while open
        var key = J.Str(path[2]);
        if (key == "photos") return PhotosOk(op);
        return key is "fields" or "narrative" or "severity" or "title" or "flight" or "labels";
    }

    // Photos on a report: up to 4 JPEG or PNG pictures, each under 600 KB (the app shrinks them before saving).
    private static bool PhotosOk(JsonObject op)
    {
        if (J.Str(op["op"]) == "del") return true;
        static bool One(JsonNode? n) => n is JsonObject p && J.Str(p["data"]) is var d && d.Length < 820_000
            && (d.StartsWith("data:image/jpeg;base64,", StringComparison.Ordinal) || d.StartsWith("data:image/png;base64,", StringComparison.Ordinal));
        return op["value"] switch
        {
            JsonArray a => a.Count <= 4 && a.All(One),
            JsonObject o => One(o),
            _ => false,
        };
    }

    public JsonObject OpenSafety(JsonObject request, DateTime now)
    {
        lock (Gate)
        {
            var year = now.Year;
            var seq = J.Str(Safety["seqYear"]) == year.ToString() ? (int)(J.Num(Safety["seq"]) ?? 0) : 0;
            seq++;
            Safety["seq"] = seq;
            Safety["seqYear"] = year.ToString();
            var id = Guid.NewGuid().ToString("N")[..12];
            var report = new JsonObject
            {
                ["id"] = id,
                ["number"] = $"SR-{year}-{seq:0000}",
                ["type"] = J.Str(request["type"]),
                ["typeName"] = J.Str(request["typeName"]),
                ["title"] = J.Str(request["title"]),
                ["status"] = "open",
                ["openedAt"] = J.Iso(now),
                ["openedBy"] = J.Str(request["openedBy"]),
                ["severity"] = J.Str(request["severity"]),
                ["flight"] = request["flight"] is JsonObject fl ? fl.DeepClone() : new JsonObject(),
                ["fields"] = request["fields"] is JsonObject fi ? fi.DeepClone() : new JsonObject(),
                ["labels"] = request["labels"] is JsonObject la ? la.DeepClone() : new JsonObject(),
                ["required"] = request["required"] is JsonArray rq ? rq.DeepClone() : new JsonArray(),
                ["narrative"] = J.Str(request["narrative"]),
            };
            SafetyReports[id] = report;
            Touch("safety");
            return (JsonObject)report.DeepClone();
        }
    }

    // Returns null when closed, or the reason it cannot be closed yet.
    public string? CloseSafety(string id, JsonObject closure, DateTime now, out JsonObject? closedReport)
    {
        closedReport = null;
        lock (Gate)
        {
            if (SafetyReports[id] is not JsonObject r) return "Report not found.";
            if (J.Str(r["status"]) == "closed") return "This report is already closed.";
            var missing = new List<string>();
            if (J.Str(r["severity"]).Length == 0) missing.Add("severity");
            if (J.Str(r["narrative"]).Trim().Length < 10) missing.Add("what happened (at least a sentence)");
            var fields = r["fields"] as JsonObject;
            foreach (var key in (r["required"] as JsonArray ?? new JsonArray()).Select(k => J.Str(k)))
                if (fields?[key] is null || (J.Str(fields[key]).Trim().Length == 0 && J.Num(fields[key]) is null))
                    missing.Add(J.Str(r["labels"]?[key]) is { Length: > 0 } l ? l : key);
            if (J.Str(closure["name"]).Trim().Length == 0) missing.Add("your name");
            if (J.Str(closure["outcome"]).Trim().Length == 0) missing.Add("the outcome");
            if (missing.Count > 0) return "Complete before closing: " + string.Join(", ", missing) + ".";

            r["status"] = "closed";
            r["closed"] = new JsonObject
            {
                ["time"] = J.Iso(now),
                ["name"] = J.Str(closure["name"]).Trim(),
                ["outcome"] = J.Str(closure["outcome"]).Trim(),
                ["actions"] = J.Str(closure["actions"]).Trim(),
                ["signature"] = J.Str(closure["signature"]),
            };
            Touch("safety");
            closedReport = (JsonObject)r.DeepClone();
            return null;
        }
    }

    public void MarkSafety(string id, string key, string value)
    {
        lock (Gate)
        {
            if (SafetyReports[id] is not JsonObject r) return;
            r[key] = value;
            Touch("safety");
        }
    }

    public string? ReadArchived(string id)
    {
        var path = Path.Combine(_flightsDir, SafeId(id) + ".json");
        return File.Exists(path) ? File.ReadAllText(path) : null;
    }

    public void DeleteArchived(string id)
    {
        lock (Gate)
        {
            try { File.Delete(Path.Combine(_flightsDir, SafeId(id) + ".json")); } catch (Exception) { }
            for (var i = History.Count - 1; i >= 0; i--)
                if (J.Str((History[i] as JsonObject)?["id"]) == id) History.RemoveAt(i);
            Broadcast(new JsonObject { ["t"] = "history", ["d"] = History.DeepClone() });
        }
    }

    // Logbook import: past flights from another logbook app (already read from its CSV by the iPad page).
    // Each becomes a closed, read-only flight marked "imported"; the same flight imported twice is skipped.
    // Imported flights count towards hours and the Pilot page.
    public (int Added, int Skipped) ImportFlights(JsonArray rows, string source)
    {
        int added = 0, skipped = 0;
        lock (Gate)
        {
            foreach (var row in rows.OfType<JsonObject>().Take(5000))
            {
                var date = J.Str(row["date"]);
                var dep = J.Str(row["dep"]).ToUpperInvariant();
                var arr = J.Str(row["arr"]).ToUpperInvariant();
                if (J.Time(row["date"]) is null || (dep.Length == 0 && arr.Length == 0)) { skipped++; continue; }
                var key = $"{date[..Math.Min(16, date.Length)]}|{dep}|{arr}|{J.Str(row["flightNo"])}";
                var hash = Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(System.Text.Encoding.UTF8.GetBytes(key)))[..16].ToLowerInvariant();
                var id = "imp" + hash;
                var path = Path.Combine(_flightsDir, id + ".json");
                if (File.Exists(path)) { skipped++; continue; }
                string Clip(string k, int n) => new string(J.Str(row[k]).Where(c => !char.IsControl(c)).Take(n).ToArray());
                var times = new JsonObject();
                foreach (var k in new[] { "out", "off", "on", "in" })
                    if (J.Time(row["times"]?[k]) is { } t) times[k] = J.Iso(t);
                if (times["out"] is null) times["out"] = J.Iso(J.Time(row["date"])!.Value);
                if (times["in"] is null && J.Num(row["blockMin"]) is { } bm && bm is > 0 and < 2000)
                    times["in"] = J.Iso(J.Time(times["out"])!.Value.AddMinutes(bm));
                if (times["off"] is null && times["on"] is null && J.Num(row["airMin"]) is { } am && am is > 0 and < 2000)
                {
                    var taxi = J.Time(times["in"]) is { } inT ? Math.Max(0, ((inT - J.Time(times["out"])!.Value).TotalMinutes - am) / 2) : 10;
                    times["off"] = J.Iso(J.Time(times["out"])!.Value.AddMinutes(taxi));
                    times["on"] = J.Iso(J.Time(times["off"])!.Value.AddMinutes(am));
                }
                var f = new JsonObject
                {
                    ["id"] = id,
                    ["imported"] = true,
                    ["source"] = source.Length > 0 ? new string(source.Take(40).ToArray()) : "CSV",
                    ["created"] = J.Iso(DateTime.UtcNow),
                    ["flightNo"] = Clip("flightNo", 12),
                    ["dep"] = new string(dep.Take(4).ToArray()),
                    ["arr"] = new string(arr.Take(4).ToArray()),
                    ["type"] = Clip("type", 8).ToUpperInvariant(),
                    ["reg"] = Clip("reg", 10).ToUpperInvariant(),
                    ["times"] = times,
                    ["fuel"] = new JsonObject(),
                    ["distanceNm"] = J.Num(row["distanceNm"]) is { } d && d is > 0 and < 12000 ? Math.Round(d) : null,
                    ["landing"] = J.Num(row["rate"]) is { } r && r is > 0 and < 3000 ? new JsonObject { ["rate"] = Math.Round(r) } : null,
                    ["goArounds"] = new JsonArray(),
                    ["remarks"] = Clip("remarks", 200),
                    ["closed"] = new JsonObject { ["time"] = J.Iso(DateTime.UtcNow), ["name"] = Clip("pic", 40) is { Length: > 0 } pic ? pic : J.Str(Settings["picName"]), ["signature"] = "", ["imported"] = true },
                };
                WriteAtomic(path, f.ToJsonString());
                added++;
            }
            if (added > 0)
            {
                LoadHistory();
                Broadcast(new JsonObject { ["t"] = "history", ["d"] = History.DeepClone() });
            }
        }
        return (added, skipped);
    }

    // ---------------------------------------------------------------- backup and restore
    // A backup is one .zip with everything a Windows reset would lose: every closed flight (so the logbook and the
    // hours), the safety reports, the settings and airline profiles, and the documents library. navdeck-backup.json
    // says what is in it. The flight in progress is not included.
    public JsonObject WriteBackup(string zipPath)
    {
        Flush();
        JsonObject manifest;
        lock (Gate)
        {
            var hours = History.OfType<JsonObject>().Sum(x => J.Num(x["blockMs"]) ?? 0) / 3600000.0;
            manifest = new JsonObject
            {
                ["app"] = "NAVDECK EFB", ["kind"] = "backup", ["format"] = 1, ["version"] = EfbServer.Version,
                ["created"] = J.Iso(DateTime.UtcNow), ["pilot"] = J.Str(Settings["picName"]),
                ["flights"] = History.Count, ["hours"] = Math.Round(hours, 1),
            };
        }
        Directory.CreateDirectory(Path.GetDirectoryName(zipPath)!);
        var tmp = zipPath + ".tmp";
        using (var fs = File.Create(tmp))
        using (var zip = new ZipArchive(fs, ZipArchiveMode.Create))
        {
            var entry = zip.CreateEntry("navdeck-backup.json", CompressionLevel.Optimal);
            using (var w = new StreamWriter(entry.Open())) w.Write(manifest.ToJsonString());
            void Add(string name, string path) { try { zip.CreateEntryFromFile(path, name, CompressionLevel.Optimal); } catch (IOException) { /* in use: next backup */ } }
            foreach (var f in Directory.EnumerateFiles(_flightsDir, "*.json")) Add("flights/" + Path.GetFileName(f), f);
            foreach (var doc in new[] { "settings", "safety", "library" })
                if (File.Exists(Path.Combine(_dir, doc + ".json"))) Add(doc + ".json", Path.Combine(_dir, doc + ".json"));
            var docs = Path.Combine(LibraryDir, "docs");
            foreach (var f in Directory.EnumerateFiles(docs, "*", SearchOption.AllDirectories))
                Add("library/docs/" + Path.GetRelativePath(docs, f).Replace('\\', '/'), f);
        }
        File.Move(tmp, zipPath, overwrite: true);
        return manifest;
    }

    // What a backup holds, from its navdeck-backup.json (null when the file is not a NAVDECK backup).
    public static JsonObject? ReadBackupInfo(string zipPath)
    {
        try
        {
            using var zip = ZipFile.OpenRead(zipPath);
            return ReadManifest(zip);
        }
        catch (Exception) { return null; }
    }

    private static JsonObject? ReadManifest(ZipArchive zip)
    {
        if (zip.GetEntry("navdeck-backup.json") is not { Length: < 100_000 } e) return null;
        using var r = new StreamReader(e.Open());
        var m = JsonNode.Parse(r.ReadToEnd()) as JsonObject;
        return J.Str(m?["app"]) == "NAVDECK EFB" && J.Str(m?["kind"]) == "backup" ? m : null;
    }

    // Puts a backup back. Flights and safety reports are added to what is here (nothing is overwritten, a flight
    // already in the logbook is skipped). everything: also the settings and airline profiles (these replace the
    // current ones) and the documents library (files not already here).
    public JsonObject RestoreBackup(string zipPath, bool everything)
    {
        using var zip = ZipFile.OpenRead(zipPath);
        if (ReadManifest(zip) is null) return new JsonObject { ["error"] = "This is not a NAVDECK EFB backup." };
        static string Read(ZipArchiveEntry e) { using var r = new StreamReader(e.Open()); return r.ReadToEnd(); }
        static JsonObject? Parse(ZipArchiveEntry e) { try { return JsonNode.Parse(Read(e)) as JsonObject; } catch (Exception) { return null; } }
        int added = 0, skipped = 0, reports = 0, docsAdded = 0;
        double addedMs = 0;
        var settingsRestored = false;
        lock (Gate)
        {
            foreach (var e in zip.Entries)
            {
                if (!e.FullName.StartsWith("flights/", StringComparison.Ordinal) || !e.Name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) continue;
                var id = SafeId(Path.GetFileNameWithoutExtension(e.Name));
                var path = Path.Combine(_flightsDir, id + ".json");
                if (id.Length == 0 || e.Length > 20_000_000 || File.Exists(path)) { skipped++; continue; }
                if (Parse(e) is not JsonObject f || f["closed"] is not JsonObject) { skipped++; continue; }
                f["id"] = id;
                WriteAtomic(path, f.ToJsonString());
                addedMs += J.Num(Summary(f)["blockMs"]) ?? 0;
                added++;
            }
            if (zip.GetEntry("safety.json") is { Length: < 50_000_000 } se && Parse(se) is JsonObject saf && saf["reports"] is JsonObject rs)
            {
                foreach (var (k, v) in rs.ToList())
                    if (v is JsonObject report && SafetyReports[k] is null) { SafetyReports[k] = report.DeepClone(); reports++; }
                // keep report numbers running on from the highest one used
                if ((J.Num(saf["seq"]) ?? 0) > (J.Num(Safety["seq"]) ?? 0) && (Safety["seqYear"] is null || J.Str(saf["seqYear"]) == J.Str(Safety["seqYear"])))
                {
                    Safety["seq"] = J.Num(saf["seq"]);
                    Safety["seqYear"] = J.Str(saf["seqYear"]);
                }
                if (reports > 0) Touch("safety");
            }
            if (everything)
            {
                if (zip.GetEntry("settings.json") is { Length: < 50_000_000 } st && Parse(st) is JsonObject ns)
                {
                    Settings = ns;
                    settingsRestored = true;
                    Touch("settings");
                }
                if (zip.GetEntry("library.json") is { Length: < 50_000_000 } le && Parse(le) is JsonObject nl)
                {
                    foreach (var (k, v) in nl.ToList())
                        if (v is not null && Library[k] is null) Library[k] = v.DeepClone();
                    Touch("library");
                }
            }
            if (added > 0)
            {
                LoadHistory();
                Broadcast(new JsonObject { ["t"] = "history", ["d"] = History.DeepClone() });
            }
        }
        if (everything)
        {
            var docs = Path.GetFullPath(Path.Combine(LibraryDir, "docs"));
            foreach (var e in zip.Entries)
            {
                if (!e.FullName.StartsWith("library/docs/", StringComparison.Ordinal) || e.FullName.EndsWith('/')) continue;
                var target = Path.GetFullPath(Path.Combine(docs, e.FullName["library/docs/".Length..]));
                if (!target.StartsWith(docs + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || File.Exists(target)) continue;   // never outside the library
                try { Directory.CreateDirectory(Path.GetDirectoryName(target)!); e.ExtractToFile(target); docsAdded++; } catch (IOException) { }
            }
        }
        return new JsonObject
        {
            ["ok"] = true, ["added"] = added, ["skipped"] = skipped, ["hours"] = Math.Round(addedMs / 3600000.0, 1),
            ["reports"] = reports, ["settings"] = settingsRestored, ["docs"] = docsAdded,
        };
    }

    private static string SafeId(string id) => new(id.Where(char.IsLetterOrDigit).Take(40).ToArray());

    // ---------------------------------------------------------------- saving

    public void Flush()
    {
        var pending = new Dictionary<string, string>();
        lock (Gate)
        {
            foreach (var doc in _dirty) pending[doc] = Doc(doc).ToJsonString();
            _dirty.Clear();
        }
        foreach (var (doc, json) in pending)
        {
            try { WriteAtomic(Path.Combine(_dir, doc + ".json"), json); } catch (Exception) { }
        }
    }

    private static void WriteAtomic(string path, string content)
    {
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, content);
        File.Move(tmp, path, overwrite: true);
    }

    public void Dispose()
    {
        _saveTimer.Dispose();
        Flush();
    }
}

// Small helpers for reading loosely typed JSON safely.
internal static class J
{
    public static string Str(JsonNode? n)
    {
        if (n is not JsonValue v) return "";
        return v.GetValueKind() switch
        {
            JsonValueKind.String => v.GetValue<string>(),
            JsonValueKind.Number => v.ToJsonString(),
            _ => "",
        };
    }

    public static double? Num(JsonNode? n)
    {
        if (n is not JsonValue v) return null;
        if (v.GetValueKind() == JsonValueKind.Number && v.TryGetValue<double>(out var d)) return d;
        if (v.GetValueKind() == JsonValueKind.Number) return double.TryParse(v.ToJsonString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var p) ? p : null;
        return null;
    }

    public static bool Bool(JsonNode? n, bool fallback) =>
        n is JsonValue v && (v.GetValueKind() == JsonValueKind.True || v.GetValueKind() == JsonValueKind.False) ? v.GetValue<bool>() : fallback;

    public static DateTime? Time(JsonNode? n) =>
        DateTime.TryParse(Str(n), System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var t) ? t : null;

    public static string Iso(DateTime t) => t.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", System.Globalization.CultureInfo.InvariantCulture);
}
