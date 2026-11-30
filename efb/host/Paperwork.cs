using System.Text;
using System.Text.Json.Nodes;

namespace NavdeckEfb;

// Automatic paperwork, so the pilot does not have to remember it:
// at pushback (off blocks) the final load sheet is issued if it was not, and the load sheet and LID are signed
// in the PIC's name. The same rules as finalise() in web/js/tabs/loads.js.
internal static class Paperwork
{
    private static readonly Random Rng = new();

    // Call inside lock (Gate). Returns true when something changed.
    public static bool SignAtPushback(Store store, JsonObject f, DateTime now)
    {
        if (f["load"] is not JsonObject l) return false;
        var changed = false;
        if (l["final"] is not JsonObject)
        {
            Finalise(l, now);
            changed = true;
        }
        var pic = (f["crew"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(c => J.Str(c["role"]) == "PIC") is { } p ? J.Str(p["name"]) : "";
        if (pic.Length == 0) pic = J.Str(store.Settings["picName"]);
        if (pic.Length == 0) pic = "PIC";
        foreach (var key in new[] { "sheetSig", "lidSig" })
        {
            if (l[key] is JsonObject) continue;
            l[key] = new JsonObject { ["name"] = pic, ["image"] = SignatureImage(pic), ["time"] = J.Iso(now), ["auto"] = true };
            changed = true;
        }
        if (changed)
            store.Notify("Load sheet signed", $"Edition {J.Num(l["edition"]) ?? 1} load sheet and LID signed automatically at pushback by {pic}.", "good");
        return changed;
    }

    // Boarding closes: a few no-shows, a few late or standby passengers, never more than the seats.
    public static void Finalise(JsonObject l, DateTime now)
    {
        int Rnd(int a, int b) => Rng.Next(a, b + 1);
        var seats = (int)(J.Num(l["seats"]) ?? 180);
        var booked = (int)(J.Num(l["booked"]) ?? 0);
        var noShows = Math.Min(booked, (int)Math.Round(booked * Rng.NextDouble() * 0.04) + (Rng.NextDouble() < 0.3 ? 1 : 0));
        var free = seats - (booked - noShows);
        var late = Math.Clamp(Rng.NextDouble() < 0.55 ? Rnd(0, 4) : 0, 0, Math.Max(0, free));
        var pax = Math.Clamp(booked - noShows + late, 0, seats);
        var jump = pax >= seats ? Rnd(0, 5) : 0;
        var bagsBooked = J.Num(l["bagsBooked"]) ?? pax;
        var bags = Math.Max(0, (int)Math.Round(bagsBooked * (pax / Math.Max(1.0, booked))) + Rnd(-3, 3));
        var holdKg = bags * (J.Num(l["bagWeight"]) ?? 15) + (J.Num(l["cargo"]) ?? 0);
        var shares = new[] { 0.24, 0.34, 0.27, 0.15 };
        var holds = shares.Select((s, i) => (Name: $"Hold {i + 1}", Kg: Math.Round(holdKg * s))).ToArray();
        holds[1].Kg += Math.Round(holdKg - holds.Sum(x => x.Kg));
        l["final"] = new JsonObject { ["pax"] = pax, ["noShows"] = noShows, ["late"] = late, ["jump"] = jump, ["bags"] = bags, ["time"] = J.Iso(now), ["auto"] = true };
        l["holds"] = new JsonArray(holds.Select(x => (JsonNode)new JsonObject { ["name"] = x.Name, ["kg"] = x.Kg }).ToArray());
        l["edition"] = (int)(J.Num(l["edition"]) ?? 0) + 1;
        l["sheetSig"] = null;
        l["lidSig"] = null;
    }

    // A handwriting-style signature of the name, as an image the app and the PDF can show.
    public static string SignatureImage(string name)
    {
        var safe = System.Security.SecurityElement.Escape(name) ?? "";
        var svg = "<svg xmlns='http://www.w3.org/2000/svg' width='400' height='120' viewBox='0 0 400 120'>" +
                  "<text x='16' y='78' font-family='Segoe Script, Brush Script MT, Lucida Handwriting, cursive' font-size='40' fill='#1d2a6b'>" + safe + "</text>" +
                  "<path d='M14 92 C 120 84, 260 98, 386 88' stroke='#1d2a6b' stroke-width='2' fill='none' opacity='.5'/></svg>";
        return "data:image/svg+xml;base64," + Convert.ToBase64String(Encoding.UTF8.GetBytes(svg));
    }
}
