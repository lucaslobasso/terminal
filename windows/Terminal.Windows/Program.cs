namespace Terminal.Windows;

static class Program
{
    public static string DataDir { get; } = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Terminal");

    [STAThread]
    static void Main()
    {
        // One window: a second launch brings the first one forward.
        using var mutex = new Mutex(true, "Terminal.Windows.SingleInstance", out var first);
        if (!first)
        {
            NativeMethods.ShowExisting();
            return;
        }

        Directory.CreateDirectory(DataDir);
        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm(Settings.Load()));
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
