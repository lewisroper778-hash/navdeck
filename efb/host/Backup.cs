using System.Text.Json.Nodes;

namespace NavdeckEfb;

// Automatic backups: after every closed flight (and at start-up when the newest is more than a week old), a backup
// goes to Documents\NAVDECK EFB Backups. The newest 10 are kept. Documents is usually synced to OneDrive, so after a
// Windows reset or on a new PC the backups are there to restore from (Settings > Backup).
internal static class AutoBackup
{
    public static string Folder => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "NAVDECK EFB Backups");
    private const int Keep = 10;
    private static readonly SemaphoreSlim Busy = new(1, 1);

    public static bool On(Store store) { lock (store.Gate) return J.Bool(store.Settings["autoBackup"], true); }

    // Makes one now. force: even when automatic backups are switched off or the logbook is empty (the Back up now button).
    public static async Task<JsonObject?> RunAsync(Store store, bool force = false)
    {
        if (!force && !On(store)) return null;
        if (!await Busy.WaitAsync(0)) return null;   // one at a time
        try
        {
            int count;
            lock (store.Gate) count = store.History.Count;
            if (count == 0 && !force) return null;
            var name = $"NAVDECK EFB backup {DateTime.Now:yyyy-MM-dd HHmm}.zip";
            var manifest = await Task.Run(() => store.WriteBackup(Path.Combine(Folder, name)));
            Prune();
            lock (store.Gate) { store.Settings["lastAutoBackup"] = J.Iso(DateTime.UtcNow); store.Touch("settings"); }
            manifest["file"] = name;
            return manifest;
        }
        catch (Exception ex)
        {
            TrackLog.Write("Automatic backup: " + ex.Message);
            return null;
        }
        finally { Busy.Release(); }
    }

    // At start-up: when there is no backup from the last week.
    public static async Task CheckDueAsync(Store store)
    {
        var newest = Files().FirstOrDefault();
        if (newest is null || DateTime.UtcNow - newest.LastWriteTimeUtc > TimeSpan.FromDays(7)) await RunAsync(store);
    }

    private static IEnumerable<FileInfo> Files() =>
        Directory.Exists(Folder) ? new DirectoryInfo(Folder).GetFiles("*.zip").OrderByDescending(f => f.LastWriteTimeUtc) : Enumerable.Empty<FileInfo>();

    private static void Prune()
    {
        foreach (var f in Files().Where(f => f.Name.StartsWith("NAVDECK EFB backup ", StringComparison.Ordinal)).Skip(Keep))
            try { f.Delete(); } catch (IOException) { }
    }

    // The backups in the folder, newest first, with what each holds (any NAVDECK backup the pilot put there counts).
    public static JsonArray List()
    {
        var list = new JsonArray();
        foreach (var f in Files().Take(30))
        {
            if (Store.ReadBackupInfo(f.FullName) is not JsonObject m) continue;
            m["file"] = f.Name;
            m["size"] = f.Length;
            list.Add(m);
        }
        return list;
    }

    // A file in the backups folder, by its name only (nothing outside the folder).
    public static string? PathOf(string name)
    {
        var file = Path.GetFileName(name);
        if (file.Length == 0 || !file.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) return null;
        var path = Path.Combine(Folder, file);
        return File.Exists(path) ? path : null;
    }
}
