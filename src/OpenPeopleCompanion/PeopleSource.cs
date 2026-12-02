using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Companion;

namespace OpenPeopleCompanion;

public sealed record Person(
    string? Id, string Name, string? Email, string? Upn, string? Title, string? Department,
    string? Office, string? Company, IReadOnlyList<string> Phones);

// Someone's place in the org: their managers (top of the org first), peers and direct reports.
public sealed record OrgView(Person Person, IReadOnlyList<Person> Managers, IReadOnlyList<Person> Peers, IReadOnlyList<Person> Reports);

// Reads people the same way Outlook on the web's People page does: Outlook's people search
// (for top people and search), Microsoft Graph (for the org chart) and Outlook's photo service.
sealed class PeopleSource(ITokenProvider tokens, HttpClient? client = null)
{
    const string UserFields = "id,displayName,mail,userPrincipalName,jobTitle,department,officeLocation,companyName,businessPhones,mobilePhone";
    const int MaxManagerLevels = 15;
    static readonly HttpClient SharedHttp = new();
    readonly HttpClient http = client ?? SharedHttp;
    readonly ConcurrentDictionary<string, Task<string?>> photos = new(StringComparer.OrdinalIgnoreCase);
    readonly ConcurrentDictionary<string, Task<Person?>> managers = new(StringComparer.OrdinalIgnoreCase);
    readonly SemaphoreSlim photoGate = new(4);

    public void Reset() { photos.Clear(); managers.Clear(); }

    // An empty query returns the people you work with most, ranked by Outlook.
    public async Task<IReadOnlyList<Person>> SearchAsync(string query, int size, CancellationToken ct = default)
    {
        var body = new JsonObject
        {
            ["Cvid"] = Guid.NewGuid().ToString(),
            ["EntityRequests"] = new JsonArray(new JsonObject
            {
                ["EntityType"] = "People",
                ["Query"] = new JsonObject { ["QueryString"] = query },
                ["Size"] = size,
                ["Provenances"] = new JsonArray("Mailbox", "Directory"),
                ["Fields"] = new JsonArray(
                    "Id", "DisplayName", "EmailAddresses", "PeopleType", "PeopleSubtype", "PersonaId",
                    "PDLItemId", "ADObjectId", "CompanyName", "Department", "OfficeLocation", "JobTitle",
                    "ImAddress", "FeatureData", "GivenName", "Surname", "AdditionalNames", "Alias", "Phones",
                    "PersonId", "MRI", "ExternalDirectoryObjectId", "UserPrincipalName"),
                ["Filter"] = new JsonObject
                {
                    ["And"] = new JsonArray(
                        new JsonObject
                        {
                            ["Or"] = new JsonArray(
                                new JsonObject { ["Term"] = new JsonObject { ["PeopleType"] = "Person" } },
                                new JsonObject { ["Term"] = new JsonObject { ["PeopleType"] = "Group" } }),
                        },
                        new JsonObject
                        {
                            ["Or"] = new JsonArray(
                                new JsonObject { ["Term"] = new JsonObject { ["PeopleSubtype"] = "OrganizationUser" } },
                                new JsonObject { ["Term"] = new JsonObject { ["PeopleSubtype"] = "OrganizationContact" } },
                                new JsonObject { ["Term"] = new JsonObject { ["PeopleSubtype"] = "PersonalContact" } },
                                new JsonObject { ["Term"] = new JsonObject { ["PeopleSubtype"] = "PersonalDistributionList" } }),
                        }),
                },
            }),
            ["Scenario"] = new JsonObject { ["Name"] = "owa.react.people" },
            ["TextDecorations"] = "1",
            ["TimeZone"] = "UTC",
            ["LogicalId"] = Guid.NewGuid().ToString(),
        };
        var json = await SendJsonAsync(TokenResource.Outlook, HttpMethod.Post, $"{tokens.Host}/search/api/v1/suggestions", body, ct);
        return ParseSuggestions(json);
    }

    internal static IReadOnlyList<Person> ParseSuggestions(JsonNode json)
    {
        var list = new List<Person>();
        foreach (var group in Arr(Get(json, "Groups")))
            foreach (var s in Arr(Get(group, "Suggestions")))
            {
                if (s == null) continue;
                var first = Arr(Get(s, "EmailAddresses")).FirstOrDefault();
                var email = Str(first) ?? Str(Get(first, "Address")) ?? Str(Get(s, "EmailAddress")) ?? Str(Get(s, "UserPrincipalName"));
                var name = Str(Get(s, "DisplayName")) ?? email;
                if (name == null) continue;
                var phones = Arr(Get(s, "Phones")).Select(p => Str(p) ?? Str(Get(p, "Number"))).OfType<string>().Distinct().ToList();
                // Id is "objectId@tenantId".
                var id = Str(Get(s, "ExternalDirectoryObjectId")) ?? Str(Get(s, "Id"))?.Split('@')[0];
                list.Add(new Person(id, name, email, Str(Get(s, "UserPrincipalName")),
                    Str(Get(s, "JobTitle")), Str(Get(s, "Department")), Str(Get(s, "OfficeLocation")), Str(Get(s, "CompanyName")), phones));
            }
        return list;
    }

    // People from your recent meetings, most frequent first.
    public async Task<IReadOnlyList<Person>> RecentAsync(string myEmail, CancellationToken ct = default)
    {
        var end = DateTime.Now.Date.AddDays(1);
        var url = $"{tokens.Host}/api/v2.0/me/calendarview?startDateTime={end.AddDays(-21):yyyy-MM-ddTHH:mm:ss}&endDateTime={end:yyyy-MM-ddTHH:mm:ss}&$top=250&$select=Attendees,Organizer";
        var json = await SendJsonAsync(TokenResource.Outlook, HttpMethod.Get, url, null, ct);
        return ParseRecent(json, myEmail);
    }

    internal static IReadOnlyList<Person> ParseRecent(JsonNode json, string myEmail)
    {
        var counts = new Dictionary<string, (string Name, int Count)>(StringComparer.OrdinalIgnoreCase);
        foreach (var e in Arr(Get(json, "value")))
        {
            // Big meetings say little about who you work with.
            var attendees = Arr(Get(e, "Attendees"));
            if (attendees.Count > 25) continue;
            var people = attendees.Select(a => Get(a, "EmailAddress")).Append(Get(Get(e, "Organizer"), "EmailAddress"));
            foreach (var p in people)
            {
                var email = Str(Get(p, "Address"));
                if (email == null || !email.Contains('@') || email.Equals(myEmail, StringComparison.OrdinalIgnoreCase)) continue;
                var name = Str(Get(p, "Name")) ?? email;
                counts[email] = counts.TryGetValue(email, out var c) ? (c.Name, c.Count + 1) : (name, 1);
            }
        }
        return counts.OrderByDescending(kv => kv.Value.Count).Take(30)
            .Select(kv => new Person(null, kv.Value.Name, kv.Key, null, null, null, null, null, [])).ToList();
    }

    // key is a directory object id, a UPN or an email address; "me" for yourself.
    public async Task<OrgView> OrgAsync(string key, CancellationToken ct = default)
    {
        var person = await GetUserAsync(key, ct) ?? throw new InvalidOperationException("That person isn't in your organization's directory.");
        var reportsTask = ListAsync($"users/{person.Id}/directReports?$select={UserFields}&$top=100", ct);
        var chain = new List<Person>();
        for (var id = person.Id!; chain.Count < MaxManagerLevels;)
        {
            var manager = await ManagerAsync(id, ct);
            if (manager?.Id == null || manager.Id == person.Id || chain.Any(m => m.Id == manager.Id)) break;
            chain.Insert(0, manager);
            id = manager.Id;
        }
        var peers = chain.Count == 0 ? [] :
            (await ListAsync($"users/{chain[^1].Id}/directReports?$select={UserFields}&$top=100", ct)).Where(p => p.Id != person.Id).ToList();
        return new OrgView(person, chain, Sort(peers), Sort(await reportsTask));
    }

    static List<Person> Sort(IEnumerable<Person> people) => people.OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase).ToList();

    async Task<Person?> GetUserAsync(string key, CancellationToken ct)
    {
        var path = key == "me" ? "me" : "users/" + Uri.EscapeDataString(key);
        try { return MapUser(await SendJsonAsync(TokenResource.Graph, HttpMethod.Get, $"https://graph.microsoft.com/v1.0/{path}?$select={UserFields}", null, ct)); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound && key.Contains('@'))
        {
            // Email addresses and sign-in names (UPNs) usually match, but not always.
            var filter = Uri.EscapeDataString($"mail eq '{key.Replace("'", "''")}'");
            var found = await ListAsync($"users?$filter={filter}&$select={UserFields}", ct);
            return found.FirstOrDefault();
        }
    }

    Task<Person?> ManagerAsync(string id, CancellationToken ct) => managers.GetOrAdd(id, async _ =>
    {
        try { return MapUser(await SendJsonAsync(TokenResource.Graph, HttpMethod.Get, $"https://graph.microsoft.com/v1.0/users/{id}/manager?$select={UserFields}", null, ct)); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound) { return null; }
    });

    async Task<List<Person>> ListAsync(string path, CancellationToken ct)
    {
        var list = new List<Person>();
        string? url = "https://graph.microsoft.com/v1.0/" + path;
        while (url != null && list.Count < 500)
        {
            var json = await SendJsonAsync(TokenResource.Graph, HttpMethod.Get, url, null, ct);
            foreach (var u in Arr(Get(json, "value")))
                if (u != null && (Str(Get(u, "@odata.type")) ?? "#microsoft.graph.user") == "#microsoft.graph.user") list.Add(MapUser(u));
            url = Str(Get(json, "@odata.nextLink"));
        }
        return list;
    }

    internal static Person MapUser(JsonNode u)
    {
        var phones = Arr(Get(u, "businessPhones")).Select(Str).Append(Str(Get(u, "mobilePhone"))).OfType<string>().Distinct().ToList();
        var email = Str(Get(u, "mail")) ?? Str(Get(u, "userPrincipalName"));
        return new Person(Str(Get(u, "id")), Str(Get(u, "displayName")) ?? email ?? "(Unknown)", email, Str(Get(u, "userPrincipalName")),
            Str(Get(u, "jobTitle")), Str(Get(u, "department")), Str(Get(u, "officeLocation")), Str(Get(u, "companyName")), phones);
    }

    // A data: URL for the person's photo, or null when they don't have one.
    public Task<string?> PhotoAsync(string email) => photos.GetOrAdd(email, async _ =>
    {
        await photoGate.WaitAsync();
        try
        {
            var escapedEmail = Uri.EscapeDataString(email).Replace("%40", "@", StringComparison.OrdinalIgnoreCase);
            var url = $"{tokens.Host}/PeopleGraphVx/v1.0/people/SMTP:{escapedEmail}/fetchResizedPhoto(height=96,width=96,allowResizeUp=true)/$value";
            using var res = await SendAsync(TokenResource.Outlook, HttpMethod.Get, url, null, default);
            var type = res.Content.Headers.ContentType?.MediaType ?? "";
            if (!res.IsSuccessStatusCode || !type.StartsWith("image/")) return null;
            return $"data:{type};base64,{Convert.ToBase64String(await res.Content.ReadAsByteArrayAsync())}";
        }
        catch (HttpRequestException) { return null; }
        finally { photoGate.Release(); }
    });

    async Task<JsonNode> SendJsonAsync(string resource, HttpMethod method, string url, JsonNode? body, CancellationToken ct)
    {
        using var res = await SendAsync(resource, method, url, body, ct);
        res.EnsureSuccessStatusCode();
        return JsonNode.Parse(await res.Content.ReadAsStringAsync(ct))!;
    }

    async Task<HttpResponseMessage> SendAsync(string resource, HttpMethod method, string url, JsonNode? body, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            var token = await tokens.GetTokenAsync(resource);
            using var req = new HttpRequestMessage(method, url);
            var parts = token.Split(' ', 2);
            req.Headers.Authorization = new AuthenticationHeaderValue(parts[0], parts[1]);
            if (body != null) req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
            var res = await http.SendAsync(req, ct);
            if (res.StatusCode == HttpStatusCode.Unauthorized && attempt == 0) { res.Dispose(); tokens.Invalidate(resource); continue; }
            return res;
        }
    }

    // Response shapes vary by tenant and endpoint version, so never assume a node's type.
    static JsonNode? Get(JsonNode? n, string name) => n is JsonObject o ? o[name] : null;
    static JsonArray Arr(JsonNode? n) => n as JsonArray ?? [];
    static string? Str(JsonNode? n)
    {
        if (n is not JsonValue || n.GetValueKind() != JsonValueKind.String) return null;
        // Outlook wraps matching search text in private-use highlight delimiters.
        var value = ((string?)n)?.Replace("\uE000", "").Replace("\uE001", "");
        return string.IsNullOrEmpty(value) ? null : value;
    }
}
