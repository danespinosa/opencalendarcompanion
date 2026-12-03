using System.Net;
using System.Text;
using Companion;
using Xunit;

namespace OpenCalendarCompanion.Tests;

public class CalendarQueryTests
{
    [Fact]
    public async Task CalendarViewUriEncodesExplicitBoundaryOffsets()
    {
        var handler = new CapturingOutlookHandler();
        using var client = new HttpClient(handler);
        var source = new OutlookRestSource(new FakeTokenProvider(), client);
        var start = new DateTime(2026, 12, 3, 0, 0, 0, DateTimeKind.Utc);
        var end = new DateTime(2026, 12, 4, 0, 0, 0, DateTimeKind.Utc);

        await source.GetAsync(start, end);

        var query = handler.CalendarViewUri!.Query;
        Assert.Contains("startDateTime=2026-12-03T00%3A00%3A00%2B00%3A00", query);
        Assert.Contains("endDateTime=2026-12-04T00%3A00%3A00%2B00%3A00", query);
        Assert.DoesNotContain(" ", query);
    }

    [Fact]
    public void CalendarBoundariesFollowLocalDstOffsetChanges()
    {
        var pacific = TimeZoneInfo.FindSystemTimeZoneById("Pacific Standard Time");

        Assert.Equal("-08:00", OutlookRestSource.FormatCalendarDateTime(
            new DateTime(2026, 3, 8, 0, 0, 0), pacific)[^6..]);
        Assert.Equal("-07:00", OutlookRestSource.FormatCalendarDateTime(
            new DateTime(2026, 3, 9, 0, 0, 0), pacific)[^6..]);
    }

    sealed class FakeTokenProvider : ITokenProvider
    {
        public string Host => "https://outlook.example";
        public Task<string> GetTokenAsync(string resource = TokenResource.Outlook) => Task.FromResult("Bearer token");
        public void Invalidate(string resource = TokenResource.Outlook) { }
    }

    sealed class CapturingOutlookHandler : HttpMessageHandler
    {
        public Uri? CalendarViewUri { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (request.RequestUri!.AbsolutePath.EndsWith("/calendarview", StringComparison.Ordinal))
                CalendarViewUri = request.RequestUri;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"value\":[]}", Encoding.UTF8, "application/json")
            });
        }
    }
}
