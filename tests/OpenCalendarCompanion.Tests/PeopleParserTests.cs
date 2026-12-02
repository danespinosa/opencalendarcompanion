using System.Text.Json.Nodes;
using OpenPeopleCompanion;
using Xunit;

namespace OpenCalendarCompanion.Tests;

public class PeopleParserTests
{
    [Fact]
    public void ParsesSuggestionsWithStringEmailsAndTenantIds()
    {
        var json = JsonNode.Parse("""
            {"Groups":[{"Suggestions":[
              {"Id":"obj-1@tenant-1","DisplayName":"Ada Lovelace","EmailAddresses":["ada@example.com"],
               "JobTitle":"Engineer","Department":"R&D","OfficeLocation":"B1","CompanyName":"Contoso"},
              {"Id":"x","DisplayName":"Object Email","EmailAddresses":[{"Address":"obj@example.com"}]},
              {"EmailAddresses":[]},
              "not an object"
            ]}]}
            """)!;

        var people = PeopleSource.ParseSuggestions(json);

        Assert.Equal(2, people.Count);
        Assert.Equal("obj-1", people[0].Id);
        Assert.Equal("ada@example.com", people[0].Email);
        Assert.Equal("Engineer", people[0].Title);
        Assert.Equal("obj@example.com", people[1].Email);
    }

    [Fact]
    public void RecentSkipsMeAndLargeMeetingsAndRanksByFrequency()
    {
        static string Attendee(string email) => "{\"EmailAddress\":{\"Name\":\"" + email + "\",\"Address\":\"" + email + "\"}}";
        var big = string.Join(",", Enumerable.Range(0, 30).Select(i => Attendee($"crowd{i}@example.com")));
        var json = JsonNode.Parse($$"""
            {"value":[
              {"Attendees":[{{Attendee("bob@example.com")}},{{Attendee("ME@example.com")}}],"Organizer":{{Attendee("amy@example.com")}}},
              {"Attendees":[{{Attendee("bob@example.com")}}],"Organizer":{{Attendee("me@example.com")}}},
              {"Attendees":[{{big}}],"Organizer":{{Attendee("amy@example.com")}}}
            ]}
            """)!;

        var people = PeopleSource.ParseRecent(json, "me@example.com");

        Assert.Equal(["bob@example.com", "amy@example.com"], people.Select(p => p.Email));
    }

    [Fact]
    public void MapUserFallsBackToUpnAndCollectsPhones()
    {
        var u = JsonNode.Parse("""
            {"id":"1","displayName":"Grace","mail":null,"userPrincipalName":"grace@example.com",
             "businessPhones":["+1 555"],"mobilePhone":"+1 555"}
            """)!;

        var p = PeopleSource.MapUser(u);

        Assert.Equal("grace@example.com", p.Email);
        Assert.Equal(["+1 555"], p.Phones);
    }
}
