using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace Companion;

// Draws a simple calendar glyph so the app ships without any image assets.
public static class AppIcon
{
    static Icon? cached;

    public static Icon Get()
    {
        if (cached != null) return cached;
        try
        {
            if (Environment.ProcessPath is { } exe && Icon.ExtractAssociatedIcon(exe) is { } embedded)
                return cached = embedded;
        }
        catch { }
        using var bmp = new Bitmap(64, 64);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            using var body = new SolidBrush(Color.White);
            using var head = new SolidBrush(Color.FromArgb(0x47, 0x9E, 0xF5));
            using var dot = new SolidBrush(Color.FromArgb(0x24, 0x24, 0x24));
            g.FillPath(body, Rounded(new Rectangle(4, 8, 56, 52), 10));
            g.FillPath(head, Rounded(new Rectangle(4, 8, 56, 18), 10));
            g.FillRectangle(head, 4, 18, 56, 8);
            for (var r = 0; r < 2; r++)
                for (var c = 0; c < 3; c++)
                    g.FillRectangle(dot, 14 + c * 14, 32 + r * 12, 8, 7);
        }
        var h = bmp.GetHicon();
        cached = (Icon)Icon.FromHandle(h).Clone();
        DestroyIcon(h);
        return cached;
    }

    static GraphicsPath Rounded(Rectangle r, int radius)
    {
        var p = new GraphicsPath();
        var d = radius * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
}
