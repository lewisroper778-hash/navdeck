namespace NavdeckEfb;

// A plain text log of what the flight tracking saw and did: connection, phase changes, recorded times, corrections
// and errors. Kept in <data folder>\logs\tracking.log (about 1 MB, the previous one kept as tracking.1.log), so a
// "it did not track my flight" report can be checked. No personal data beyond what is in the flight itself.
internal static class TrackLog
{
    private static readonly object Gate = new();
    private static string? _file;
    private const long MaxBytes = 1_000_000;

    public static void Init(string dataDir)
    {
        var dir = Path.Combine(dataDir, "logs");
        Directory.CreateDirectory(dir);
        _file = Path.Combine(dir, "tracking.log");
    }

    public static string? FilePath => _file;

    public static void Write(string message)
    {
        if (_file is null) return;
        try
        {
            lock (Gate)
            {
                var info = new FileInfo(_file);
                if (info.Exists && info.Length > MaxBytes) File.Move(_file, Path.ChangeExtension(_file, ".1.log"), overwrite: true);
                File.AppendAllText(_file, $"{DateTime.UtcNow:yyyy-MM-dd HH:mm:ss}z  {message}{Environment.NewLine}");
            }
        }
        catch (Exception)
        {
            // logging must never stop the tracking
        }
    }

    // The newest part of the log (both files), for Settings > Tracking log.
    public static string Tail(int maxChars = 300_000)
    {
        if (_file is null) return "";
        lock (Gate)
        {
            var older = Path.ChangeExtension(_file, ".1.log");
            var text = (File.Exists(older) ? File.ReadAllText(older) : "") + (File.Exists(_file) ? File.ReadAllText(_file) : "");
            return text.Length > maxChars ? text[^maxChars..] : text;
        }
    }
}
