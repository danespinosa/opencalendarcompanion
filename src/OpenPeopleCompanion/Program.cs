using System.Reflection;
using Companion;

namespace OpenPeopleCompanion;

static class Program
{
    [STAThread]
    static void Main()
    {
        var app = new AppInfo("OpenPeopleCompanion", "Open People Companion", "Open people",
            "https://outlook.office.com/people/", Keys.P, Assembly.GetExecutingAssembly());
        CompanionApp.Run(app, (popup, tokens) =>
        {
            var source = new PeopleSource(tokens);
            popup.AppMessage = (type, m) => type switch
            {
                "search" => popup.ReplyAsync(m, async () => await source.SearchAsync(PopupForm.Str(m, "q"), m.TryGetProperty("size", out var s) ? s.GetInt32() : 25)),
                "org" => popup.ReplyAsync(m, async () => await source.OrgAsync(PopupForm.Str(m, "key"))),
                "recent" => popup.ReplyAsync(m, async () => await source.RecentAsync(PopupForm.Str(m, "me"))),
                "photo" => popup.ReplyAsync(m, async () => (object?)await source.PhotoAsync(PopupForm.Str(m, "email")) ?? ""),
                "reset" => Task.Run(source.Reset),
                _ => Task.CompletedTask,
            };
        });
    }
}
