"use strict";

// ---------- host bridge ----------
const host = window.chrome && window.chrome.webview;
const demo = !host || location.search.includes("demo");
const pending = new Map();
let nextId = 1;

function send(msg) { if (host) host.postMessage(msg); }

// Asks the app for data: search, org, recent or photo. Resolves with the reply's data.
function request(type, payload) {
  if (demo) return Promise.resolve(demoReply(type, payload || {}));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ type, id, ...payload });
  });
}

if (host) {
  host.addEventListener("message", (e) => {
    const m = e.data;
    if (m.type === "data" || m.type === "error") {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.type === "data" ? p.resolve(m.data) : p.reject(new Error(m.message));
    } else if (m.type === "refresh") {
      refresh();
    } else if (m.type === "shown") {
      onShown();
    }
  });
}

// ---------- helpers ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") Object.entries(v).forEach(([p, val]) => el.style.setProperty(p, val));
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const $ = (id) => document.getElementById(id);
const svg = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 20 20"); s.innerHTML = d; return s; };
const ICONS = {
  back: '<path d="M12.35 15.85a.5.5 0 0 1-.7 0l-5.5-5.5a.5.5 0 0 1 0-.7l5.5-5.5a.5.5 0 0 1 .7.7L7.21 10l5.14 5.15a.5.5 0 0 1 0 .7Z"/>',
  chat: '<path d="M10 2a8 8 0 1 1-3.61 15.14l-.12-.07-3.65.92a.5.5 0 0 1-.62-.45v-.08l.01-.08.92-3.64-.06-.11A7.95 7.95 0 0 1 2.05 10.5L2 10a8 8 0 0 1 8-8Zm0 1a7 7 0 0 0-6.1 10.42.5.5 0 0 1 .06.28l-.02.1-.75 3.01 3.02-.75a.5.5 0 0 1 .19-.01l.1.03.09.04A7 7 0 1 0 10 3Z"/>',
  call: '<path d="m6.99 2.07.9-.27a2 2 0 0 1 2.38 1.08l.71 1.58a2 2 0 0 1-.46 2.28l-1.32 1.23a.5.5 0 0 0-.15.31c-.04.35.2 1.03.74 1.98.4.68.76 1.16 1.08 1.44.22.2.34.24.4.22l1.75-.53a2 2 0 0 1 2.21.73l1.01 1.4a2 2 0 0 1-.24 2.63l-.7.66a3 3 0 0 1-2.9.68c-2.07-.64-3.98-2.53-5.72-5.55C3.14 8.94 2.5 6.34 3.03 4.2a3 3 0 0 1 1.91-2.13Z"/>',
  mail: '<path d="M15.5 4A2.5 2.5 0 0 1 18 6.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 2 14.5v-8A2.5 2.5 0 0 1 4.5 4h11ZM17 7.96l-6.75 3.97a.5.5 0 0 1-.42.04l-.08-.04L3 7.96v6.54c0 .83.67 1.5 1.5 1.5h11c.83 0 1.5-.67 1.5-1.5V7.96ZM15.5 5h-11C3.67 5 3 5.67 3 6.5v.3l7 4.12 7-4.12v-.3c0-.83-.67-1.5-1.5-1.5Z"/>',
  meet: '<path d="M14.5 3A2.5 2.5 0 0 1 17 5.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 14.5v-9A2.5 2.5 0 0 1 5.5 3h9ZM16 7H4v7.5c0 .83.67 1.5 1.5 1.5h9c.83 0 1.5-.67 1.5-1.5V7Zm-6 1.5c.28 0 .5.22.5.5v1.5H12a.5.5 0 0 1 0 1h-1.5V13a.5.5 0 0 1-1 0v-1.5H8a.5.5 0 0 1 0-1h1.5V9c0-.28.22-.5.5-.5Z"/>',
  star: '<path d="M9.1 2.9a1 1 0 0 1 1.8 0l1.93 3.91 4.31.63a1 1 0 0 1 .56 1.7l-3.12 3.05.73 4.3a1 1 0 0 1-1.45 1.05L10 15.51l-3.86 2.03a1 1 0 0 1-1.45-1.05l.74-4.3L2.3 9.14a1 1 0 0 1 .56-1.7l4.31-.63L9.1 2.9Z"/>',
};
const icon = (name) => svg(ICONS[name]);

function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2000);
}

function showMenu(x, y, items) {
  const el = $("menu");
  el.replaceChildren(...items.filter(Boolean).map((it) => it === "-" ? h("hr") :
    h("button", { role: "menuitem", onclick: () => { hideMenu(); it[1](); } }, it[0])));
  el.hidden = false;
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + "px";
  el.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + "px";
  el.querySelector("button")?.focus();
}
function hideMenu() { $("menu").hidden = true; }

function showStatus(text, retry) {
  const el = $("status");
  el.replaceChildren();
  if (!text) { el.hidden = true; return; }
  el.append(text);
  if (retry) el.append(" ", h("a", { onclick: retry }, "Try again"));
  el.hidden = false;
}

// ---------- state ----------
const state = {
  tab: ["top", "favorites", "recent", "org"].includes(localStorage.getItem("tab")) ? localStorage.getItem("tab") : "top",
  query: "",
  stack: [],          // people opened from a list; the last one is shown
  lastShown: Date.now(),
};
let cache = {};       // promises keyed by what they load
const photos = new Map();

function cached(key, load) {
  if (!cache[key]) cache[key] = load().catch((err) => { delete cache[key]; throw err; });
  return cache[key];
}
const keyOf = (p) => p.id || p.upn || p.email;
const me = () => cached("org:me", () => request("org", { key: "me" }));
const org = (p) => keyOf(p) === "me" ? me() : cached("org:" + keyOf(p).toLowerCase(), () => request("org", { key: keyOf(p) }));

function refresh() {
  cache = {};
  photos.clear();
  send({ type: "reset" });
  render();
}

function onShown() {
  if (Date.now() - state.lastShown > 10 * 60000) { delete cache.top; delete cache.recent; render(); }
  state.lastShown = Date.now();
}

// ---------- favorites (kept in this app's WebView storage) ----------
function favorites() { try { return JSON.parse(localStorage.getItem("favorites")) || []; } catch { return []; } }
const isFavorite = (p) => !!p.email && favorites().some((f) => f.email.toLowerCase() === p.email.toLowerCase());
function toggleFavorite(p) {
  if (!p.email) return;
  const list = favorites().filter((f) => f.email.toLowerCase() !== p.email.toLowerCase());
  const adding = list.length === favorites().length;
  if (adding) list.push(p);
  localStorage.setItem("favorites", JSON.stringify(list.sort((a, b) => a.name.localeCompare(b.name))));
  toast(adding ? "Added to favorites" : "Removed from favorites");
  render();
}

// ---------- avatars ----------
function initials(name) {
  const parts = name.replace(/\(.*?\)|\[.*?\]/g, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}
const AVATAR_COLORS = ["#c50f1f", "#a74109", "#986f0b", "#0b6a0b", "#038387", "#005b70", "#0078d4", "#4f6bed", "#5c2e91", "#8764b8", "#881798", "#c239b3", "#498205", "#5d5a58"];
function avatarColor(s) { let n = 0; for (const c of s) n = (n * 31 + c.charCodeAt(0)) >>> 0; return AVATAR_COLORS[n % AVATAR_COLORS.length]; }

function avatar(p, size) {
  const el = h("div", { class: "avatar" + (size ? " " + size : ""), style: { "--c": avatarColor(p.email || p.name) }, "aria-hidden": "true" }, initials(p.name));
  if (p.email) {
    const key = p.email.toLowerCase();
    if (!photos.has(key)) photos.set(key, request("photo", { email: p.email }).catch(() => ""));
    photos.get(key).then((src) => { if (src) el.replaceChildren(h("img", { src, alt: "" })); });
  }
  return el;
}

// ---------- rendering ----------
const subtitle = (p) => [p.title, p.department].filter(Boolean).join(" · ") || p.email || "";

function personRow(p, opts = {}) {
  return h("button", {
    class: "person" + (opts.current ? " current" : ""), style: opts.depth != null ? { "--depth": opts.depth } : null,
    title: p.email || p.name,
    onclick: () => openPerson(p), oncontextmenu: (e) => personMenu(e, p),
  }, avatar(p, opts.small ? "small" : ""), h("div", { class: "info" }, h("div", { class: "name" }, p.name), h("div", { class: "sub" }, subtitle(p))));
}

function list(people, empty) {
  return people.length ? people.map((p) => personRow(p)) : [h("div", { class: "empty" }, empty)];
}

// Shows a few people and a "Show all" link for long lists, such as big teams.
function collapsible(title, people, limit) {
  const box = h("div");
  const draw = (all) => box.replaceChildren(h("div", { class: "section" }, `${title} (${people.length})`),
    ...(all ? people : people.slice(0, limit)).map((p) => personRow(p)),
    ...(!all && people.length > limit ? [h("button", { class: "more-btn", onclick: () => draw(true) }, "Show all")] : []));
  draw(people.length <= limit + 2);
  return box;
}

function orgSection(view) {
  const depth = view.managers.length;
  return [
    depth > 0 && h("div", { class: "section" }, "Reports to"),
    h("div", { class: "chain" },
      view.managers.map((m, i) => personRow(m, { depth: i, small: true })),
      personRow(view.person, { depth, current: true })),
    view.reports.length > 0 && collapsible("Direct reports", view.reports, 10),
    view.peers.length > 0 && collapsible("Works with", view.peers, 6),
  ];
}

let renderToken = 0;
async function show(build) {
  const token = ++renderToken;
  const scroller = $("scroller");
  showStatus("");
  const slow = setTimeout(() => token === renderToken && showStatus("Loading…"), 250);
  try {
    const kids = await build();
    if (token !== renderToken) return;
    scroller.replaceChildren(...kids.flat().filter(Boolean));
    showStatus("");
  } catch (err) {
    if (token !== renderToken) return;
    scroller.replaceChildren();
    showStatus(friendly(err), () => render());
  } finally { clearTimeout(slow); }
}

function friendly(err) {
  const m = String(err && err.message || err);
  if (/sign.?in/i.test(m)) return "Sign in to Outlook on the web from the tray menu to see people.";
  return "Couldn't load people. " + m;
}

function render() {
  for (const b of $("tabs").children) b.setAttribute("aria-selected", String(!state.stack.length && !state.query && b.dataset.tab === state.tab));
  if (state.stack.length) return renderPerson(state.stack[state.stack.length - 1]);
  if (state.query) {
    const q = state.query;
    return show(async () => list(await cached("search:" + q.toLowerCase(), () => request("search", { q, size: 25 })), "No people found."));
  }
  switch (state.tab) {
    case "favorites": return show(async () => list(favorites(), "No favorites yet. Open someone and tap the star."));
    case "recent": return show(async () => {
      const mine = await me();
      return list(await cached("recent", () => request("recent", { me: mine.person.email || "" })), "Nobody from your recent meetings.");
    });
    case "org": return show(async () => orgSection(await me()));
    default: return show(async () => list(await cached("top", () => request("search", { q: "", size: 30 })), "No people yet."));
  }
}

function renderPerson(p) {
  const back = h("button", { class: "back", onclick: goBack }, icon("back"), state.stack.length > 1 ? "Back" : "All people");
  // Show the card right away; the org chart walk can take a few seconds.
  const token = ++renderToken;
  const head = h("div", null, card(p), facts(p));
  const slot = h("div", { class: "empty" }, "Loading org chart…");
  showStatus("");
  $("scroller").replaceChildren(back, head, slot);
  org(p).then((view) => {
    if (token !== renderToken) return;
    const person = { ...p, ...Object.fromEntries(Object.entries(view.person).filter(([, v]) => v != null && v.length !== 0)) };
    head.replaceChildren(...[card(person), facts(person)].flat().filter(Boolean));
    slot.replaceWith(...orgSection(view).flat().filter(Boolean));
  }, (err) => {
    if (token === renderToken) slot.textContent = "No org chart for this person. " + err.message;
  });
}

function card(p) {
  const fav = isFavorite(p);
  const action = (name, label, fn, on) => h("button", { class: "action" + (on ? " on" : ""), onclick: fn, title: label }, icon(name), label);
  return [
    h("div", { class: "card" }, avatar(p, "big"), h("div", { class: "name selectable" }, p.name),
      p.title && h("div", { class: "sub selectable" }, p.title), p.department && h("div", { class: "sub selectable" }, p.department)),
    p.email && h("div", { class: "actions" },
      action("chat", "Chat", () => chat(p)),
      action("call", "Call", () => call(p)),
      action("mail", "Email", () => send({ type: "mail", to: p.email, subject: "" })),
      action("meet", "Meet", () => meet(p)),
      action("star", fav ? "Favorite" : "Add", () => toggleFavorite(p), fav)),
  ];
}

function facts(p) {
  const row = (k, v) => v && h("div", { class: "fact" }, h("div", { class: "k" }, k), h("div", { class: "v selectable" }, v));
  const link = (text, fn) => h("a", { onclick: fn }, text);
  const rows = [
    p.email && row("Email", link(p.email, () => { send({ type: "copy", text: p.email }); toast("Email copied"); })),
    ...(p.phones || []).map((n) => row("Phone", link(n, () => { send({ type: "copy", text: n }); toast("Number copied"); }))),
    row("Office", p.office),
    row("Company", p.company),
  ].filter(Boolean);
  return rows.length && h("div", { class: "facts" }, rows);
}

// ---------- actions (deep links into Teams and Outlook) ----------
const users = (p) => encodeURIComponent(p.email);
function chat(p) { send({ type: "join", url: `https://teams.microsoft.com/l/chat/0/0?users=${users(p)}` }); }
function call(p) { send({ type: "join", url: `https://teams.microsoft.com/l/call/0/0?users=${users(p)}` }); }
function meet(p) { send({ type: "open", url: `https://outlook.office.com/calendar/deeplink/compose?to=${users(p)}` }); }

function personMenu(e, p) {
  e.preventDefault();
  showMenu(e.clientX, e.clientY, [
    ["Open", () => openPerson(p)],
    p.email && ["Chat in Teams", () => chat(p)],
    p.email && ["Call in Teams", () => call(p)],
    p.email && ["Send email", () => send({ type: "mail", to: p.email, subject: "" })],
    p.email && ["Schedule a meeting", () => meet(p)],
    "-",
    p.email && ["Copy email", () => { send({ type: "copy", text: p.email }); toast("Email copied"); }],
    p.email && [isFavorite(p) ? "Remove from favorites" : "Add to favorites", () => toggleFavorite(p)],
  ]);
}

function openPerson(p) {
  const top = state.stack[state.stack.length - 1];
  if (top && keyOf(top) === keyOf(p)) return;
  state.stack.push(p);
  render();
  $("scroller").scrollTop = 0;
}
function goBack() { state.stack.pop(); render(); }

// ---------- wiring ----------
for (const b of $("tabs").children) b.onclick = () => {
  state.tab = b.dataset.tab;
  localStorage.setItem("tab", state.tab);
  state.stack = [];
  state.query = "";
  $("search").value = "";
  render();
};

$("more").onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  showMenu(r.right - 220, r.bottom + 4, [
    ["Refresh", refresh],
    ["Open Outlook People", () => send({ type: "open", url: "https://outlook.office.com/people/" })],
    "-",
    ["About Open People Companion", () => send({ type: "open", url: "https://github.com/shanselman/opencalendarcompanion" })],
  ]);
};

let searchTimer;
$("search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.query = e.target.value.trim(); state.stack = []; render(); }, 250);
});

document.addEventListener("click", (e) => { if (!$("menu").contains(e.target) && !e.target.closest("#more")) hideMenu(); });
document.addEventListener("contextmenu", (e) => { if (!e.defaultPrevented && e.target.tagName !== "INPUT") e.preventDefault(); });
document.addEventListener("keydown", (e) => {
  const inInput = e.target.tagName === "INPUT";
  if (e.key === "Escape") {
    if (!$("menu").hidden) hideMenu();
    else if (state.stack.length) goBack();
    else if (state.query || (inInput && e.target.value)) { $("search").value = ""; state.query = ""; render(); }
    else send({ type: "hide" });
  } else if (!inInput && e.key === "Backspace" && state.stack.length) goBack();
  else if ((e.ctrlKey && e.key.toLowerCase() === "f") || (!inInput && e.key === "/")) { e.preventDefault(); $("search").focus(); }
});

render();

// ---------- demo data (used when opened outside the app, e.g. for screenshots) ----------
function demoReply(type, m) {
  const P = (id, name, title, department, manager) => ({ id, name, email: id + "@example.com", upn: id + "@example.com", title, department,
    office: "Building 42", company: "Contoso", phones: ["+1 555 0100"], manager });
  const people = [
    P("dana", "Dana Whitfield", "Chief Executive Officer", "Office of the CEO", null),
    P("avery", "Avery Lee", "Corporate Vice President", "Developer Division", "dana"),
    P("chris", "Chris Park", "Partner Director of Product", "Developer Division", "avery"),
    P("you", "Jordan Smith", "Principal Product Manager", "Developer Tools", "chris"),
    P("morgan", "Morgan Diaz", "Senior Software Engineer", "Developer Tools", "you"),
    P("sam", "Sam Rivera", "Software Engineer II", "Developer Tools", "you"),
    P("riley", "Riley Chen", "Senior Designer", "Developer Tools", "you"),
    P("taylor", "Taylor Brooks", "Principal Product Manager", "Developer Tools", "chris"),
    P("jamie", "Jamie Fox", "Product Manager", "Developer Tools", "chris"),
    P("casey", "Casey Morgan", "Director of Engineering", "Developer Division", "avery"),
  ];
  const byId = Object.fromEntries(people.map((p) => [p.id, p]));
  const kids = (id) => people.filter((p) => p.manager === id);
  if (type === "search") return people.filter((p) => p.id !== "you" && p.name.toLowerCase().includes((m.q || "").toLowerCase()));
  if (type === "recent") return [byId.morgan, byId.taylor, byId.sam];
  if (type === "photo") return "";
  if (type === "org") {
    const person = m.key === "me" ? byId.you : byId[m.key] || people.find((p) => p.email === m.key);
    const managers = [];
    for (let id = person.manager; id; id = byId[id].manager) managers.unshift(byId[id]);
    return { person, managers, peers: person.manager ? kids(person.manager).filter((p) => p !== person) : [], reports: kids(person.id) };
  }
}
