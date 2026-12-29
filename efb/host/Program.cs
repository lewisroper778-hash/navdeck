namespace NavdeckEfb;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        // Headless check used by the automated build.
        var test = Array.FindIndex(args, a => a.Equals("--selftest", StringComparison.OrdinalIgnoreCase));
        if (test >= 0)
        {
            var dir = test + 1 < args.Length ? args[test + 1] : Path.Combine(Path.GetTempPath(), "navdeck-efb-selftest");
            return SelfTest.Run(dir);
        }

        using var single = new Mutex(true, "NavdeckEFB.SingleInstance", out var first);
        if (!first)
        {
            MessageBox.Show("NAVDECK EFB is already running. Look for its icon in the system tray.",
                "NAVDECK EFB", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }

        ApplicationConfiguration.Initialize();
        using var store = new Store();
        TrackLog.Init(store.DataDir);
        TrackLog.Write($"NAVDECK EFB {EfbServer.Version} started");
        var runways = Task.Run(() => RunwayDb.LoadEmbedded());   // loads in the background; only needed at touchdown
        var engine = new FlightEngine(store, runways);
        var server = new EfbServer(store, engine);
        try
        {
            server.StartAsync().GetAwaiter().GetResult();
        }
        catch (Exception ex)
        {
            MessageBox.Show("NAVDECK EFB could not start its local server:\n" + ex.Message,
                "NAVDECK EFB", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        using var poller = new SimPoller(engine, () => J.Str(store.Settings["simLoad"]) == "light", () => J.Str(store.Settings["simLink"]));
        poller.Start();
        using var outbox = new ReportOutbox(store);
        server.Outbox = outbox;
        server.Engine = engine;
        engine.LiveSink = (ev, info) => { if (J.Bool(store.Settings["liveUpdates"], true)) outbox.EnqueueLive(ev, info); };
        engine.FaultSink = fault => J.Bool(store.Settings["sendReports"], true) && J.Bool(store.Settings["sendFaults"], true) && outbox.EnqueueFault(fault);
        var hidden = args.Any(a => a.Equals("--minimized", StringComparison.OrdinalIgnoreCase));
        var form = new MainForm(store, server, hidden);
        outbox.PdfRenderer = form.RenderPdfAsync;
        outbox.Start();
        using var traffic = new LiveTraffic(store, () => engine.Telemetry, outbox.NasUrl, outbox.NasKey);
        traffic.Start();
        server.Traffic = traffic;
        // a weekly automatic backup if no flight has made one (see AutoBackup)
        _ = Task.Run(async () => { await Task.Delay(TimeSpan.FromMinutes(2)); await AutoBackup.CheckDueAsync(store); });
        // app updates from the NAVDECK GitHub releases (see Updater)
        using var updater = new Updater(store, () => engine.Telemetry) { ExitApp = form.ExitForUpdate };
        server.Updater = updater;
        updater.Start();
        Application.Run(form);

        poller.Dispose();
        server.DisposeAsync().AsTask().Wait(3000);
        return 0;
    }
}

// Reads the simulator through FSUIPC7 on its own thread, reconnecting by itself.
internal sealed class SimPoller : IDisposable
{
    private readonly FlightEngine _engine;
    private readonly Func<bool> _light;
    private readonly Func<string> _linkChoice;
    private readonly CancellationTokenSource _cts = new();
    private Thread? _thread;

    // light: the pilot chose "Light" simulator load in Settings (no add-on L:vars, slower reading in cruise).
    // linkChoice: "simconnect", "fsuipc" or "" (automatic: SimConnect first, FSUIPC when SimConnect cannot connect).
    public SimPoller(FlightEngine engine, Func<bool>? light = null, Func<string>? linkChoice = null)
    {
        _engine = engine;
        _light = light ?? (() => false);
        _linkChoice = linkChoice ?? (() => "");
    }

    public static string Connection { get; private set; } = "";

    public void Start()
    {
        _thread = new Thread(Loop) { IsBackground = true, Name = "FSUIPC" };
        _thread.Start();
    }

    private void Loop()
    {
        using var simConnect = new SimConnectLink();
        using var fsuipc = new FsuipcLink();
        ISimLink link = simConnect;
        var token = _cts.Token;
        var wasOpen = false;
        var lastFaultRead = DateTime.MinValue;
        while (!token.IsCancellationRequested)
        {
            try
            {
                var choice = _linkChoice();
                if (link.IsOpen && ((choice == "fsuipc" && link == simConnect) || (choice == "simconnect" && link == fsuipc)))
                    link.Close();     // the pilot changed the connection in Settings
                if (!link.IsOpen)
                {
                    if (wasOpen)
                    {
                        wasOpen = false;
                        Connection = "";
                        _engine.Disconnected();
                    }
                    ISimLink? opened = null;
                    if (choice != "fsuipc" && simConnect.TryOpen()) opened = simConnect;
                    else if (choice != "simconnect" && fsuipc.TryOpen()) opened = fsuipc;
                    if (opened is null)
                    {
                        _engine.Waiting(choice == "fsuipc" ? "fsuipc" : "sim");
                        token.WaitHandle.WaitOne(2500);
                        continue;
                    }
                    link = opened;
                    wasOpen = true;
                    Connection = link.Name;
                    TrackLog.Write($"Simulator link: {link.Name}" + (link == fsuipc && simConnect.LastError is { } why ? $" (SimConnect: {why})" : ""));
                }

                if (link.Read() is not { } sample) { _engine.Waiting("loading"); token.WaitHandle.WaitOne(250); continue; }
                _engine.Feed(sample, DateTime.UtcNow, link.SimUtc, link.AircraftTitle);

                var light = _light();
                var agl = double.IsFinite(sample.AglFt) ? sample.AglFt : double.PositiveInfinity;
                var nearGround = !sample.OnGround && agl < 400;

                // Add-on warning lights and GSX states: two L:vars per pass at most, none in the last 400 ft
                // (where smooth frames matter most) and none at all in Light mode.
                if (!light && !nearGround) link.PumpLVars(2);

                // Aircraft warning lights every 2 seconds (from the cache, so this costs the simulator nothing extra).
                if ((DateTime.UtcNow - lastFaultRead).TotalSeconds >= 2)
                {
                    lastFaultRead = DateTime.UtcNow;
                    if (link.ReadFaults(withLVars: !light, withGsx: sample.OnGround) is { } reading) _engine.FaultsUpdate(reading, DateTime.UtcNow, link.SimUtc, link.AircraftTitle);
                    if (sample.OnGround && link.ReadGsxStates() is { } gsx) _engine.GsxUpdate(gsx, DateTime.UtcNow, link.SimUtc);
                }

                // How often to read: fast near the ground so the touchdown point is precise, slow in the cruise.
                var wait = nearGround ? 100
                    : sample.OnGround ? 250
                    : agl < 3000 ? 250
                    : agl < 10000 ? 500
                    : 1000;
                if (light && !nearGround) wait = Math.Max(wait, sample.OnGround || agl < 3000 ? 500 : 2000);
                token.WaitHandle.WaitOne(wait);
            }
            catch (Exception ex)
            {
                // Never silent: an error here would stop the flight being tracked.
                _engine.LogError("simulator link", ex);
                token.WaitHandle.WaitOne(1000);
            }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _thread?.Join(1500);
    }
}
