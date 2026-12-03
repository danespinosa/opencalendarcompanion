"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const appPath = path.join(__dirname, "..", "..", "src", "OpenCalendarCompanion", "wwwroot", "app.js");
const source = fs.readFileSync(appPath, "utf8").split("// ---------- wiring ----------")[0];
const event = (start, subject = "Meeting") => ({
  start: `${start}T09:00:00`,
  end: `${start}T10:00:00`,
  subject,
  isAllDay: false,
  isCancelled: false
});
const tick = () => new Promise((resolve) => setImmediate(resolve));

function calendar(view = "day") {
  const loads = [];
  let listener;
  const host = {
    postMessage: (message) => loads.push(message),
    addEventListener: (_, callback) => { listener = callback; }
  };
  const context = vm.createContext({
    window: { chrome: { webview: host } },
    location: { search: "" },
    localStorage: { getItem: () => view },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: { getElementById() { return null; }, addEventListener() {} },
    setTimeout,
    clearTimeout,
    Date,
    Intl,
    __renders: [],
    __statuses: []
  });

  vm.runInContext(`${source}
    render = (scroll) => __renders.push({ subjects: Array.from(state.events, (item) => item.subject) });
    showStatus = (text, retry) => __statuses.push({ text, retry });
    globalThis.calendarTest = { state, ensure, onShown };
  `, context);

  return {
    ...context.calendarTest,
    loads,
    renders: context.__renders,
    statuses: context.__statuses,
    reply(message, events = [], categories = {}) {
      listener({ data: { type: "data", id: message.id, events, categories } });
    },
    fail(message, text = "load failed") {
      listener({ data: { type: "error", id: message.id, message: text } });
    }
  };
}

test("foreground renders first, then the complete prefetch replaces it", async () => {
  const app = calendar();
  app.state.selected = new Date(2026, 11, 3);
  const foreground = app.ensure();
  assert.equal(app.loads[0].start, "2026-12-03T00:00:00");
  assert.equal(app.loads[0].end, "2026-12-04T00:00:00");

  app.reply(app.loads[0], [event("2026-12-03", "Visible now")], { Blue: "Preset1" });
  await foreground;
  assert.deepEqual(Array.from(app.renders.at(-1).subjects), ["Visible now"]);
  assert.equal(app.loads[1].start, "2026-11-22T00:00:00");
  assert.equal(app.loads[1].end, "2027-01-03T00:00:00");

  app.reply(app.loads[1], [
    event("2026-12-03", "Visible now"),
    event("2026-12-20", "Prefetched later date")
  ], { Green: "Preset2" });
  await tick();
  assert.deepEqual(Array.from(app.renders.at(-1).subjects), ["Visible now", "Prefetched later date"]);
  assert.equal(app.state.categories.Green, "Preset2");
});

test("initial Agenda loads all 14 visible days before prefetching", async () => {
  const app = calendar("agenda");
  app.state.selected = new Date(2026, 11, 3);
  const foreground = app.ensure();
  assert.equal(app.loads[0].end, "2026-12-17T00:00:00");

  app.reply(app.loads[0], [
    event("2026-12-03", "First"),
    event("2026-12-16", "Last")
  ]);
  await foreground;
  assert.deepEqual(Array.from(app.state.events, (item) => item.subject), ["First", "Last"]);
  assert.equal(app.loads.length, 2);
});

test("shown deduplicates pending work and Day navigation/Agenda reuse the full-range request", async () => {
  const app = calendar();
  app.state.selected = new Date(2026, 11, 3);
  const foreground = app.ensure();
  app.onShown();
  app.onShown();
  assert.equal(app.loads.length, 1, "shown does not duplicate a foreground request");

  app.reply(app.loads[0], [event("2026-12-03", "Today")]);
  await foreground;
  const prefetch = app.loads[1];
  app.onShown();
  assert.equal(app.loads.length, 2, "shown does not duplicate a fresh prefetch");

  app.state.view = "agenda";
  const agenda = app.ensure();
  app.state.selected = new Date(2026, 11, 4);
  const navigation = app.ensure();
  assert.equal(app.loads.length, 2, "usable in-flight coverage is reused for Agenda and navigation");

  app.reply(prefetch, [
    event("2026-12-03", "Today"),
    event("2026-12-16", "Agenda end")
  ]);
  await agenda;
  await navigation;
  assert.deepEqual(Array.from(app.state.events, (item) => item.subject), ["Today", "Agenda end"]);
});

test("repeated shown events reuse a forced refresh for stale data", async () => {
  const app = calendar();
  app.state.selected = new Date(2026, 11, 3);
  app.state.events = [event("2026-12-03", "Stale")];
  app.state.range = { start: new Date(2026, 11, 3), end: new Date(2026, 11, 4) };
  app.state.loadedAt = Date.now() - 61000;

  app.onShown();
  app.onShown();
  assert.equal(app.loads.length, 1, "the stale forced refresh remains owned by the repeated shown events");
});

test("adopting an in-flight prefetch invalidates foreground work from an intervening date", async () => {
  for (const returnToFarAway of [false, true]) {
    const app = calendar();
    app.state.selected = new Date(2026, 11, 3);
    const day = app.ensure();
    app.reply(app.loads[0], [event("2026-12-03", "December")]);
    await day;
    const decemberPrefetch = app.loads[1];

    app.state.view = "agenda";
    app.state.selected = new Date(2027, 1, 1);
    const farAway = app.ensure();
    app.state.selected = new Date(2026, 11, 3);
    const agenda = app.ensure();
    assert.equal(app.loads.length, 3, "the compatible prefetch is reused");
    if (returnToFarAway) {
      app.state.selected = new Date(2027, 1, 1);
      app.ensure();
    }

    app.reply(returnToFarAway ? app.loads[2] : decemberPrefetch,
      returnToFarAway ? [event("2027-02-01", "February")] : [
        event("2026-12-03", "December"),
        event("2026-12-16", "December agenda end")
      ]);
    await (returnToFarAway ? farAway : agenda);
    if (returnToFarAway)
      assert.deepEqual(Array.from(app.state.events, (item) => item.subject), ["February"]);
    app.reply(returnToFarAway ? decemberPrefetch : app.loads[2],
      returnToFarAway ? [event("2026-12-03", "Stale December")] : [
        event("2027-02-01", "Wrong far-away data")
      ]);
    await (returnToFarAway ? agenda : farAway);

    assert.deepEqual(Array.from(app.state.events, (item) => item.subject),
      returnToFarAway ? ["February"] : ["December", "December agenda end"]);
  }
});

test("stale foreground results cannot overwrite newer navigation", async () => {
  const app = calendar();
  app.state.selected = new Date(2026, 11, 3);
  const oldLoad = app.ensure();
  app.state.selected = new Date(2027, 0, 20);
  const newLoad = app.ensure();

  app.reply(app.loads[1], [event("2027-01-20", "New")]);
  await newLoad;
  app.reply(app.loads[0], [event("2026-12-03", "Old")]);
  await oldLoad;
  assert.deepEqual(Array.from(app.state.events, (item) => item.subject), ["New"]);
});

test("background failure retains data and forced retry replaces it", async () => {
  const app = calendar();
  app.state.selected = new Date(2026, 11, 3);
  const foreground = app.ensure();
  app.reply(app.loads[0], [event("2026-12-03", "Keep this")]);
  await foreground;

  app.fail(app.loads[1], "prefetch failed");
  await tick();
  assert.deepEqual(Array.from(app.state.events, (item) => item.subject), ["Keep this"]);
  assert.equal(app.statuses.at(-1).text, "Couldn't load all calendar dates.");
  assert.equal(app.statuses.at(-1).retry, true);

  const retry = app.ensure(true);
  assert.equal(app.loads.length, 3);
  app.reply(app.loads[2], [event("2026-12-03", "Refreshed")]);
  await retry;
  assert.deepEqual(Array.from(app.state.events, (item) => item.subject), ["Refreshed"]);
  assert.equal(app.loads.length, 4);
});
