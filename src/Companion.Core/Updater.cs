using Updatum;

namespace Companion;

// Portable auto-update from GitHub Releases (same approach as Windows Edge Light). Every
// companion exe ships in one ZIP, so updating from either app replaces both.
static class Updater
{
    static UpdatumManager? manager;
    static bool busy;

    public static async Task CheckAsync(AppInfo app, bool interactive)
    {
        // OCC_PIN marks a local debug session; don't nag it with release updates.
        if (busy || (!interactive && Environment.GetEnvironmentVariable("OCC_PIN") == "1")) return;
        busy = true;
        try
        {
            manager ??= new UpdatumManager("shanselman", "opencalendarcompanion")
            {
                FetchOnlyLatestRelease = true,
                InstallUpdateSingleFileExecutableName = app.Id,
            };
            if (!interactive) await Task.Delay(TimeSpan.FromSeconds(5));
            var available = await manager.CheckForUpdatesAsync();
            if (!available)
            {
                if (interactive) MessageBox.Show("You're on the latest version.", app.Name);
                return;
            }
            var tag = manager.LatestRelease?.TagName ?? "a new version";
            var notes = manager.GetChangelog(true) ?? "";
            if (notes.Length > 800) notes = notes[..800] + "…";
            var answer = MessageBox.Show($"{app.Name} {tag} is available.\n\n{notes}\n\nUpdate and restart now?",
                "Update available", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (answer != DialogResult.Yes) return;
            // Updatum only closes this process; ask the other companion apps to exit so their exes
            // aren't locked while the new files are copied in.
            foreach (var id in AppInfo.AllIds.Where(id => id != app.Id))
                if (EventWaitHandle.TryOpenExisting(CompanionApp.ExitSignalName(id), out var exit)) using (exit) exit.Set();
            await manager.DownloadAndInstallUpdateAsync();
        }
        catch (Exception ex)
        {
            if (interactive) MessageBox.Show("Couldn't check for updates:\n" + ex.Message, app.Name);
        }
        finally { busy = false; }
    }
}
