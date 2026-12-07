using System.Net;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Terminal.Windows;

/// <summary>
/// The window: a WebView2 showing the Terminal web client served by the Terminal server (the Docker
/// container). It never starts a server. When the server does not answer, a small page explains it
/// and offers Retry.
/// </summary>
public sealed class MainForm : Form
{
    public const string WindowTitle = "Terminal";

    // transit-ui tokens: --bg, --text, --muted, Terminal's --accent / --on-accent.
    static readonly Color Bg = Color.FromArgb(0x29, 0x1f, 0x1e);

    // WM_APPCOMMAND and its media commands (winuser.h).
    const int WM_APPCOMMAND = 0x0319;
    const int APPCOMMAND_MEDIA_NEXTTRACK = 11;
    const int APPCOMMAND_MEDIA_PREVIOUSTRACK = 12;
    const int APPCOMMAND_MEDIA_PLAY_PAUSE = 14;
    const int APPCOMMAND_MEDIA_PLAY = 46;
    const int APPCOMMAND_MEDIA_PAUSE = 47;

    readonly Settings settings;
    readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Bg };
    readonly NotifyIcon tray;
    readonly WindowChrome chrome;
    static readonly HttpClient Probe = new() { Timeout = TimeSpan.FromSeconds(5) };
    readonly EventHandler displayChanged;
    readonly RegisteredWaitHandle? showWait;

    public MainForm(Settings settings, EventWaitHandle? showSignal = null)
    {
        this.settings = settings;
        chrome = new WindowChrome(this, () => web.CoreWebView2);
        Text = WindowTitle; // constant, so a second launch can find this window
        BackColor = Bg;
        MinimumSize = new Size(640, 480);
        using (var s = typeof(MainForm).Assembly.GetManifestResourceStream("terminal.ico"))
            if (s is not null) Icon = new Icon(s);
        RestorePlacement();
        Controls.Add(web);

        var menu = new ContextMenuStrip();
        menu.Items.Add(new ToolStripMenuItem("Open", null, (_, _) => ShowFromTray()));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(new ToolStripMenuItem("Exit", null, (_, _) => Close()));
        tray = new NotifyIcon { Icon = TrayIcon() ?? Icon, Text = WindowTitle, Visible = true, ContextMenuStrip = menu };
        tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) ShowFromTray(); };

        // A second launch sets this event; a display going away re-checks the window.
        if (showSignal is not null)
            showWait = ThreadPool.RegisterWaitForSingleObject(showSignal, (_, _) => { if (IsHandleCreated) BeginInvoke(ShowFromTray); }, null, -1, false);
        displayChanged = (_, _) => { if (IsHandleCreated) BeginInvoke(EnsureOnScreen); };
        Microsoft.Win32.SystemEvents.DisplaySettingsChanged += displayChanged;

        Load += async (_, _) => await Start();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            Microsoft.Win32.SystemEvents.DisplaySettingsChanged -= displayChanged;
            showWait?.Unregister(null);
        }
        base.Dispose(disposing);
    }

    /// <summary>The tray glyph (tray.ico from transit-ui: 16/20/24/32 px), at the size the shell asks for.</summary>
    static Icon? TrayIcon()
    {
        using var s = typeof(MainForm).Assembly.GetManifestResourceStream("tray.ico");
        return s is null ? null : new Icon(s, SystemInformation.SmallIconSize);
    }

    void ShowFromTray()
    {
        // Hidden or minimized windows are not moved when a monitor goes away: bring them back on a screen.
        EnsureOnScreen();
        if (WindowState == FormWindowState.Minimized) { WindowState = FormWindowState.Normal; EnsureOnScreen(); }
        Show();
        Activate();
    }

    async Task Start()
    {
        // Chromium hands the OS media keys to the page's Media Session when this feature is on.
        var options = new CoreWebView2EnvironmentOptions("--enable-features=HardwareMediaKeyHandling");
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "WebView2"), options);
        await web.EnsureCoreWebView2Async(env);
        chrome.BringOverlayToTop();
        var core = web.CoreWebView2;
        // Release: no devtools, no context menu, no browser shortcuts (F5, Ctrl+P, ...). "devtools": true in terminal.json brings them back.
        var dev = settings.Devtools;
        core.Settings.AreDevToolsEnabled = dev;
        core.Settings.AreDefaultContextMenusEnabled = dev;
        core.Settings.AreBrowserAcceleratorKeysEnabled = dev;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsZoomControlEnabled = true;
        core.WebMessageReceived += OnMessage;
        // PIN gate: this app is a trusted device. The header goes on every request to the server origin
        // (page, fetches, media, workers: all source kinds), and only there, never to other hosts.
        if (!string.IsNullOrEmpty(settings.DeviceKey) && Uri.TryCreate(settings.ServerUrl, UriKind.Absolute, out var serverUri))
        {
            var deviceKey = settings.DeviceKey;
            core.AddWebResourceRequestedFilter(serverUri.GetLeftPart(UriPartial.Authority) + "/*",
                CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += (_, e) => e.Request.Headers.SetHeader("X-Transit-Device", deviceKey);
        }
        // The web Fullscreen API (the player's own fullscreen button, element.requestFullscreen) goes through the same window toggle.
        core.ContainsFullScreenElementChanged += (_, _) => SetFullscreen(core.ContainsFullScreenElement);
        core.NewWindowRequested += (_, e) => e.Handled = true;
        // A new page reports its own caption rects; the old ones are stale.
        core.NavigationStarting += (_, _) => chrome.Reset();
        await Connect();
    }

    async Task Connect()
    {
        var url = settings.ServerUrl;
        web.CoreWebView2.NavigateToString(Page("Connecting to " + url + " ...", null));
        string? error = null;
        try
        {
            using var res = await Probe.GetAsync(url + "/api/health");
            if (!res.IsSuccessStatusCode) error = $"The server answered {(int)res.StatusCode}.";
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException)
        {
            error = e.Message;
        }
        if (error is null) web.CoreWebView2.Navigate(url + "/");
        else web.CoreWebView2.NavigateToString(Page("Terminal could not reach its server",
            $"{error}\n\nServer: {url}\nChange it in {settings.Path} (\"server\"), or start the Terminal server (Docker) and retry."));
    }

    void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string json;
        try { json = e.WebMessageAsJson; } catch { return; }
        if (chrome.OnWebMessage(json)) return; // window:min|max|close|hello, {type:'chrome'}
        if (json == "\"retry\"") _ = Connect();
        else if (json == "\"fullscreen:1\"") SetFullscreen(true);
        else if (json == "\"fullscreen:0\"") SetFullscreen(false);
        else if (json == "\"fullscreen:toggle\"") SetFullscreen(!fullscreen); // F11 pressed inside the page
    }

    bool fullscreen;
    FormBorderStyle prevBorder;
    FormWindowState prevState;
    Rectangle prevBounds;

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.F11)
        {
            SetFullscreen(!fullscreen);
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    /// <summary>Borderless over the whole current screen (taskbar included); leaving restores border, state and bounds.</summary>
    void SetFullscreen(bool on)
    {
        if (on != fullscreen)
        {
            if (on)
            {
                prevBorder = FormBorderStyle;
                prevState = WindowState;
                prevBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                SavePlacement();
                var screen = Screen.FromControl(this).Bounds;
                // Maximized with a border would stop at the work area; drop to Normal, remove the border, then cover the screen.
                WindowState = FormWindowState.Normal;
                FormBorderStyle = FormBorderStyle.None;
                Bounds = screen;
            }
            else
            {
                FormBorderStyle = prevBorder;
                WindowState = FormWindowState.Normal;
                Bounds = prevBounds;
                if (prevState == FormWindowState.Maximized) WindowState = FormWindowState.Maximized;
            }
            fullscreen = on;
            chrome.Fullscreen = on;
        }
        try { web.CoreWebView2?.PostWebMessageAsString("fullscreen-changed:" + (fullscreen ? "1" : "0")); } catch { }
    }

    /// <summary>
    /// Media keys. WebView2 normally gives them to the page's Media Session; one that still reaches
    /// this window as WM_APPCOMMAND was not taken, so it goes to the page as a message instead.
    /// </summary>
    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        chrome.HandleCreated(); // frameless: see WindowChrome.cs
    }

    protected override void WndProc(ref Message m)
    {
        if (chrome.WndProc(ref m, base.WndProc)) return;
        if (m.Msg == WM_APPCOMMAND)
        {
            var cmd = (int)(((long)m.LParam >> 16) & 0xFFF);
            var name = cmd switch
            {
                APPCOMMAND_MEDIA_PLAY_PAUSE => "playpause",
                APPCOMMAND_MEDIA_PLAY => "play",
                APPCOMMAND_MEDIA_PAUSE => "pause",
                APPCOMMAND_MEDIA_NEXTTRACK => "next",
                APPCOMMAND_MEDIA_PREVIOUSTRACK => "previous",
                _ => null,
            };
            if (name is not null)
            {
                try { web.CoreWebView2?.PostWebMessageAsString("media:" + name); } catch { }
                m.Result = 1;
                return;
            }
        }
        base.WndProc(ref m);
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        SavePlacement();
        tray.Visible = false;
        tray.Dispose();
        base.OnFormClosing(e);
    }

    /// <summary>True when the window's top strip (title area) shows on some screen, enough to grab and drag.</summary>
    static bool OnScreen(Rectangle r)
    {
        var strip = new Rectangle(r.X, r.Y, r.Width, 48);
        foreach (var s in Screen.AllScreens)
        {
            var i = Rectangle.Intersect(strip, s.WorkingArea);
            if (i.Width >= 120 && i.Height >= 24) return true;
        }
        return false;
    }

    /// <summary>Centres a size (at most 90% of the area, never below the minimum) in the area under the cursor.</summary>
    Rectangle CenteredOnCursorScreen(Size want)
    {
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        var w = Math.Max(MinimumSize.Width, Math.Min(want.Width, area.Width * 9 / 10));
        var h = Math.Max(MinimumSize.Height, Math.Min(want.Height, area.Height * 9 / 10));
        return new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h);
    }

    /// <summary>Moves the window onto the screen under the cursor when it is off every screen (a monitor was switched off).</summary>
    void EnsureOnScreen()
    {
        var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        if (OnScreen(b)) return;
        var target = CenteredOnCursorScreen(b.Size);
        if (WindowState == FormWindowState.Maximized)
        {
            WindowState = FormWindowState.Normal;
            Bounds = target;
            WindowState = FormWindowState.Maximized;
        }
        else Bounds = target;
    }

    void RestorePlacement()
    {
        var p = Placement.Load();
        var rect = p is null ? Rectangle.Empty : new Rectangle(p.X, p.Y, p.Width, p.Height);
        StartPosition = FormStartPosition.Manual;
        if (p is null || rect.Width < 640 || rect.Height < 480 || !OnScreen(rect))
        {
            Bounds = CenteredOnCursorScreen(new Size(1280, 800));
            return;
        }
        Bounds = rect;
        if (p.Maximized) WindowState = FormWindowState.Maximized;
    }

    void SavePlacement()
    {
        if (fullscreen)
        {
            // Closing while fullscreen: keep the windowed placement from before.
            new Placement { X = prevBounds.X, Y = prevBounds.Y, Width = prevBounds.Width, Height = prevBounds.Height, Maximized = prevState == FormWindowState.Maximized }.Save();
            return;
        }
        var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        new Placement { X = b.X, Y = b.Y, Width = b.Width, Height = b.Height, Maximized = WindowState == FormWindowState.Maximized }.Save();
    }

    /// <summary>A small page for "connecting" and errors, with a Retry button when something failed.</summary>
    static string Page(string title, string? detail)
    {
        var body = detail is null
            ? ""
            : $"<pre>{WebUtility.HtmlEncode(detail)}</pre><button onclick=\"chrome.webview.postMessage('retry')\">Retry</button>";
        return "<!doctype html><html><head><meta charset=utf-8><title>Terminal</title><style>"
            + "body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#291f1e;color:#ede8e3;font:15px 'Segoe UI',sans-serif}"
            + "div{max-width:640px;padding:24px}h1{font-size:22px;margin:0 0 12px}pre{white-space:pre-wrap;color:#958a85;font:13px Consolas,monospace;max-height:50vh;overflow:auto}"
            + "button{margin-top:12px;padding:8px 20px;border:0;border-radius:18px;background:#a3333d;color:#ede8e3;font:600 14px 'Segoe UI';cursor:pointer}"
            + "</style></head><body>" + WindowChrome.PageCaption(WindowTitle, "#ede8e3", "#958a85", "#a3333d") + $"<div><h1>{WebUtility.HtmlEncode(title)}</h1>{body}</div></body></html>";
    }
}
