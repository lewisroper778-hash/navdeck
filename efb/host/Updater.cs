using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace NavdeckEfb;

// App updates from the NAVDECK GitHub releases.
// When NAVDECK opens, and every 30 minutes after, the releases are looked at. When it is newer than this copy, every screen (the PC and the
// tablets) shows "Update available" in the notifications and on the top bar, with an Update now button. If the pilot
// has not updated within a day of the release, it installs by itself, but only when no flight is in progress (never
// between pushback and on blocks, and never while the aircraft is in the air), after a one-minute warning.
// The installer is downloaded, checked against the SHA-256 fingerprint published with the release, and run silently;
// NAVDECK closes, the new version is installed and NAVDECK starts again by itself.
internal sealed class Updater : IDisposable
{
    // All recent releases: the repository also publishes NAVDECK Desktop releases, so GitHub's "latest" is not
    // always the EFB. The newest EFB release (tag efb-vX.Y.Z-buildN) is picked from this list.
    private const string ReleasesUrl = "https://api.github.com/repos/lewisroper778-hash/navdeck/releases?per_page=30";
    public static readonly TimeSpan AutoInstallAfter = TimeSpan.FromHours(24);
    private static readonly TimeSpan CheckEvery = TimeSpan.FromMinutes(30);
    private static readonly HttpClient Http = CreateClient();

    private readonly Store _store;
    private readonly Func<JsonObject> _telemetry;
    private readonly CancellationTokenSource _cts = new();
    private readonly SemaphoreSlim _installing = new(1, 1);
    private Task? _loop;
    private JsonObject? _available;          // the newer release, as sent to the screens
    private string _status = "";             // "", "countdown", "downloading", "installing", "error"
    private int _progress;
    private string _error = "";
    private DateTime? _countdownEnd;
    private string _notifiedTag = "";

    // Closes NAVDECK so the installer can replace its files (set by Program to the main window).
    public Action? ExitApp { get; set; }

    public Updater(Store store, Func<JsonObject> telemetry)
    {
        _store = store;
        _telemetry = telemetry;
    }

    // This copy: the version in the project file and the GitHub build number it was built by (none for a local build).
    public static string Version => EfbServer.Version;
    public static int Build =>
        int.TryParse(typeof(Updater).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(a => a.Key == "BuildNumber")?.Value, out var b) ? b : 0;

    public void Start() => _loop = Task.Run(() => LoopAsync(_cts.Token));

    private async Task LoopAsync(CancellationToken token)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(3), token); } catch (OperationCanceledException) { return; }   // check straight away when NAVDECK opens
        var lastCheck = DateTime.MinValue;
        while (!token.IsCancellationRequested)
        {
            try
            {
                if (DateTime.UtcNow - lastCheck >= CheckEvery) { lastCheck = DateTime.UtcNow; await CheckAsync(token); }
                await AutoInstallAsync(token);
            }
            catch (Exception ex) when (!token.IsCancellationRequested) { TrackLog.Write("Update check: " + ex.Message); }
            try { await Task.Delay(TimeSpan.FromSeconds(30), token); } catch (OperationCanceledException) { return; }
        }
    }

    // What the screens show: nothing when up to date.
    public JsonObject State()
    {
        var o = new JsonObject { ["version"] = Version, ["build"] = Build };
        if (_available is not null)
        {
            o["available"] = _available.DeepClone();
            o["status"] = _status;
            o["progress"] = _progress;
            if (_error.Length > 0) o["error"] = _error;
            if (_countdownEnd is { } c) o["installAt"] = J.Iso(c);
        }
        return o;
    }

    private void Publish() => _store.Broadcast(new JsonObject { ["t"] = "update", ["d"] = State() });

    // Looks at the latest release. Returns true when a newer version is available.
    public async Task<bool> CheckAsync(CancellationToken token)
    {
        using var res = await Http.GetAsync(ReleasesUrl, token);
        if (!res.IsSuccessStatusCode) return _available is not null;
        var newest = NewestEfb(JsonNode.Parse(await res.Content.ReadAsStringAsync(token)) as JsonArray);
        if (newest is null) return _available is not null;
        var (rel, version, build) = newest.Value;
        var tag = J.Str(rel["tag_name"]);
        if (!IsNewer(version, build)) { if (_available is not null && _status != "installing") { _available = null; _status = ""; Publish(); } return false; }

        var asset = (rel?["assets"] as JsonArray)?.OfType<JsonObject>()
            .FirstOrDefault(a => J.Str(a["name"]).EndsWith(".exe", StringComparison.OrdinalIgnoreCase));
        var url = J.Str(asset?["browser_download_url"]);
        if (url.Length == 0) return false;
        // the fingerprint: GitHub's own digest of the file, or the SHA-256 line in the release notes
        var notes = J.Str(rel?["body"]);
        var sha = J.Str(asset?["digest"]) is { } d && d.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase) ? d[7..]
            : Regex.Match(notes, @"SHA-256:\s*`*([0-9A-Fa-f]{64})") is { Success: true } h ? h.Groups[1].Value : "";
        var published = J.Time(rel?["published_at"]) ?? DateTime.UtcNow;

        var changed = J.Str(_available?["tag"]) != tag;
        _available = new JsonObject
        {
            ["tag"] = tag,
            ["version"] = version,
            ["build"] = build,
            ["title"] = J.Str(rel?["name"]) is { Length: > 0 } t ? t : "NAVDECK EFB " + version,
            ["notes"] = WhatsNew(notes),
            ["published"] = J.Iso(published),
            ["autoInstall"] = J.Iso(published + AutoInstallAfter),
            ["url"] = url,
            ["sha256"] = sha.ToLowerInvariant(),
            ["size"] = J.Num(asset?["size"]),
        };
        if (changed) { _status = ""; _error = ""; _countdownEnd = null; }
        Publish();
        if (_notifiedTag != tag)
        {
            _notifiedTag = tag;
            _store.Notify("Update available", $"NAVDECK EFB {version} (build {build}) is ready. Tap Update now on the top bar, or it installs by itself after {(published + AutoInstallAfter).ToLocalTime():ddd HH:mm} when you are not flying.", "warn");
        }
        return true;
    }

    // The newest published EFB release in GitHub's list (other products' releases and drafts are skipped).
    internal static (JsonObject Release, string Version, int Build)? NewestEfb(JsonArray? releases)
    {
        (JsonObject, string, int)? best = null;
        System.Version? bestV = null;
        foreach (var rel in releases?.OfType<JsonObject>() ?? Enumerable.Empty<JsonObject>())
        {
            if (J.Bool(rel["draft"], false) || J.Bool(rel["prerelease"], false)) continue;
            var m = Regex.Match(J.Str(rel["tag_name"]), @"^efb-v(\d+\.\d+\.\d+)-build(\d+)$");
            if (!m.Success || !System.Version.TryParse(m.Groups[1].Value, out var v)) continue;
            var b = int.Parse(m.Groups[2].Value);
            if (best is null || v > bestV || (v == bestV && b > best.Value.Item3)) { best = (rel, Shown(rel, m.Groups[1].Value), b); bestV = v; }
        }
        return best;
    }

    // A small fix can have a fourth number (3.1.0.1). Its tag keeps three, because copies up to 3.1.0 only read
    // tags like efb-v3.1.0-build160; the full number is in the release's title, and the build number says it is newer.
    private static string Shown(JsonObject rel, string tagVersion) =>
        Regex.Match(J.Str(rel["name"]), @"\((\d+\.\d+\.\d+\.\d+)\)") is { Success: true } m && m.Groups[1].Value.StartsWith(tagVersion + ".", StringComparison.Ordinal)
            ? m.Groups[1].Value : tagVersion;

    private static System.Version? Three(string version) =>
        System.Version.TryParse(version, out var v) ? new System.Version(v.Major, v.Minor, Math.Max(0, v.Build)) : null;

    internal static bool IsNewer(string version, int build)
    {
        if (Three(version) is not { } v || Three(Version) is not { } mine) return false;
        return v > mine || (v == mine && Build > 0 && build > Build);
    }

    // The release notes without the install instructions and the fingerprint (those are for the download page).
    internal static string WhatsNew(string notes)
    {
        var text = Regex.Replace(notes, @"(?s)\*\*Download:\*\*.*?(?=\n### What|\z)", "");
        text = Regex.Replace(text, @"(?m)^SHA-256:.*$", "").Trim();
        return text.Length > 2000 ? text[..2000] + "…" : text;
    }

    // Safe to install: no flight between pushback and on blocks, and not in the air.
    public bool SafeNow()
    {
        var tel = _telemetry();
        if (J.Bool(tel["connected"], false) && !J.Bool(tel["onGround"], true)) return false;
        JsonObject f;
        lock (_store.Gate) f = (JsonObject)_store.Flight.DeepClone();
        if (f["closed"] is JsonObject) return true;
        var t = f["times"] as JsonObject;
        var pushed = J.Str(t?["out"]).Length > 0;
        var blocksIn = J.Str(t?["in"]).Length > 0;
        return !pushed || blocksIn;
    }

    private async Task AutoInstallAsync(CancellationToken token)
    {
        if (_available is null || _status is "downloading" or "installing") return;
        var due = J.Time(_available["autoInstall"]) is { } at && DateTime.UtcNow >= at;
        if (!due) return;
        if (!SafeNow())
        {
            if (_countdownEnd is not null) { _countdownEnd = null; _status = ""; Publish(); }   // a flight started: wait for it to end
            return;
        }
        if (_countdownEnd is null)
        {
            _countdownEnd = DateTime.UtcNow.AddMinutes(1);
            _status = "countdown";
            Publish();
            _store.Notify("Updating in one minute", $"NAVDECK EFB {J.Str(_available["version"])} installs now that you are not flying. NAVDECK closes and opens again by itself.", "warn");
            return;
        }
        if (DateTime.UtcNow >= _countdownEnd) await InstallAsync(token);
    }

    // Download, check and run the installer. Returns an error, or null once the installer has started.
    public async Task<string?> InstallAsync(CancellationToken token)
    {
        if (_available is null) return "NAVDECK EFB is up to date.";
        if (!SafeNow()) return "Finish the flight first: updates are not installed between pushback and on blocks.";
        if (!await _installing.WaitAsync(0, token)) return null;   // already installing
        try
        {
            var a = (JsonObject)_available.DeepClone();
            var sha = J.Str(a["sha256"]);
            if (sha.Length != 64) return Fail("The update has no fingerprint to check it against, so it was not installed.");
            _status = "downloading"; _progress = 0; _error = ""; Publish();

            var dir = Path.Combine(Path.GetTempPath(), "NAVDECK-EFB-update");
            Directory.CreateDirectory(dir);
            var file = Path.Combine(dir, $"NAVDECK-EFB-Setup-{J.Str(a["tag"])}.exe");
            using (var res = await Http.GetAsync(J.Str(a["url"]), HttpCompletionOption.ResponseHeadersRead, token))
            {
                if (!res.IsSuccessStatusCode) return Fail($"The download failed ({(int)res.StatusCode}). It is tried again later.");
                var total = res.Content.Headers.ContentLength ?? (long?)J.Num(a["size"]) ?? 0;
                await using var src = await res.Content.ReadAsStreamAsync(token);
                await using var dst = File.Create(file);
                var buf = new byte[81920];
                long done = 0; int read, last = -1;
                while ((read = await src.ReadAsync(buf, token)) > 0)
                {
                    await dst.WriteAsync(buf.AsMemory(0, read), token);
                    done += read;
                    var pct = total > 0 ? (int)(done * 100 / total) : 0;
                    if (pct != last && pct % 5 == 0) { last = pct; _progress = pct; Publish(); }
                }
            }
            string hash;
            await using (var fs = File.OpenRead(file)) hash = Convert.ToHexString(await SHA256.HashDataAsync(fs, token)).ToLowerInvariant();
            if (hash != sha) { try { File.Delete(file); } catch (Exception) { } return Fail("The downloaded update did not match its fingerprint, so it was not installed. It is tried again later."); }
            if (!SafeNow()) { _status = ""; Publish(); return "A flight started, so the update waits until it ends."; }

            _status = "installing"; _progress = 100; Publish();
            TrackLog.Write($"Installing update {J.Str(a["tag"])}");
            // silent install for this user; AUTOUPDATE=1 makes the installer start NAVDECK again when it is done
            Process.Start(new ProcessStartInfo(file, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /AUTOUPDATE=1") { UseShellExecute = false });
            await Task.Delay(1500, token);   // let the screens show "Installing"
            ExitApp?.Invoke();
            return null;
        }
        catch (Exception ex) when (!token.IsCancellationRequested)
        {
            return Fail("The update could not be installed: " + ex.Message);
        }
        finally { _installing.Release(); }
    }

    private string Fail(string message)
    {
        _status = "error"; _error = message; _countdownEnd = null;
        // try again in an hour rather than straight away
        if (_available is not null && J.Time(_available["autoInstall"]) is { } at && at < DateTime.UtcNow.AddHours(1))
            _available["autoInstall"] = J.Iso(DateTime.UtcNow.AddHours(1));
        Publish();
        TrackLog.Write("Update: " + message);
        return message;
    }

    private static HttpClient CreateClient()
    {
        var c = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        c.DefaultRequestHeaders.UserAgent.ParseAdd($"NAVDECK-EFB/{EfbServer.Version}");
        c.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        return c;
    }

    public void Dispose() { _cts.Cancel(); try { _loop?.Wait(2000); } catch (Exception) { } _cts.Dispose(); }
}
