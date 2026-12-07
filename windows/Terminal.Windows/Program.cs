namespace Terminal.Windows;

static class Program
{
    public static string DataDir { get; private set; } = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Terminal");

    [STAThread]
    static void Main(string[] args)
    {
        // Development: `--data-dir <folder>` runs a separate instance (own WebView2 profile, window.json
        // and terminal.json, own single-instance lock) next to an installed one.
        var custom = Array.IndexOf(args, "--data-dir") is var i and >= 0 && i + 1 < args.Length ? Path.GetFullPath(args[i + 1]) : null;
        if (custom is not null) DataDir = custom;
        // One window: a second launch brings the first one forward.
        var lockName = "Terminal.Windows.SingleInstance" + (custom is null ? "" : "." + custom.ToLowerInvariant().Replace('\\', '/'));
        using var mutex = new Mutex(true, lockName, out var first);
        if (!first)
        {
            // Signal the first instance (it re-checks the placement); fall back to finding its window.
            if (EventWaitHandle.TryOpenExisting(lockName + ".Show", out var ev)) { using (ev) ev.Set(); }
            else NativeMethods.ShowExisting();
            return;
        }
        using var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, lockName + ".Show");

        Directory.CreateDirectory(DataDir);
        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm(Settings.Load(), showSignal));
    }
}

static class NativeMethods
{
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetForegroundWindow(IntPtr hWnd);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    static extern IntPtr FindWindow(string? className, string windowName);

    public static void ShowExisting()
    {
        var h = FindWindow(null, MainForm.WindowTitle);
        if (h == IntPtr.Zero) return;
        ShowWindow(h, 9); // SW_RESTORE
        SetForegroundWindow(h);
    }
}
