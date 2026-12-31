/**
 * Fire to Fire: Who's Who, a player-facing gallery of the NPCs the party has met (Foundry v11).
 *
 * The content lives in an ordinary journal, so it survives if this module is ever turned off:
 *   "Who's Who"            one page per NPC and one page per group. A page players can't
 *                          observe is hidden: Reveal sets it to Observer.
 *   "Who's Who (GM notes)" a GM-only journal holding the private GM note for each page.
 * Everything else (sections, the tag tree, tag colours) is in world settings.
 *
 * NPC page flags (f2f-tools.ww): { kind: "npc", img, short, tagline, quote, tags[], main[], major, actorId, notes[] }
 * Group page flags:              { kind: "group", icon, color, motto, members[{id, role}], notes[] }
 * The page's own text is the description.
 *
 * Players add party notes through the GM's client (module socket), so a GM must be connected.
 */

const MOD = "f2f-tools";
const SOCKET = `module.${MOD}`;
const FLAG = "ww";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const OBSERVER = 2, NONE = 0;
const NEUTRAL = "#9a917f";

export const ICONS = {
  crown: "M3 19h18M4 19l-1-11 5 4 4-7 4 7 5-4-1 11",
  tower: "M6 21V4h2.5v2.5H11V4h2v2.5h2.5V4H18v17M10 21v-4a2 2 0 0 1 4 0v4M6 10h12",
  fish: "M3 12c3-5 9-6 14-2l4-3v10l-4-3c-5 4-11 3-14-2zM8 11.5h.01",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6",
  star: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7z",
  key: "M15 3a5 5 0 1 1 0 10a5 5 0 1 1 0-10M11.5 11.5L3 20M6 17l2 2M8.5 14.5l2 2",
  flame: "M12 3c1 3.5 5 6 5 11a5 5 0 0 1-10 0c0-2.2 1-3.8 2.2-5 .2 1.8 1.1 3 2.3 3.4C11 8.7 11.2 5.2 12 3z",
  scales: "M12 4v16M7 20h10M4 7h16M6 7l-3 6h6zM18 7l-3 6h6z",
  book: "M4 19V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM8 7h8",
  moon: "M20 14A8 8 0 1 1 10 4a6 6 0 0 0 10 10z",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  leaf: "M5 19c0-9 6-14 15-14 0 9-5 15-14 15zM5 19l8-8"
};

const DEFAULT_TREE = {
  "Windylyne City": "Windylyne", "The Rock": "Windylyne", "Darktown": "Windylyne City", "The Shadow": "Windylyne City",
  "The Shore": "Windylyne City", "Sun Ring": "Windylyne City", "The Telmeret": "Darktown", "Dock taskforce": "The Shore",
  "College": "The Rock", "Windylyne Keep": "The Rock", "House Uidih": "Windylyne Keep", "Faculty": "College",
  "The Fishery": "College", "Student Council": "College", "Disciplinary Committee": "College", "Higher Artistries": "College",
  "Religious Studies": "College", "Traditional Wizardry": "College", "Practical Wizardry": "College",
  "Experimental Wizardry": "College", "General Education": "College", "The Spaedell": "College"
};
const DEFAULT_COLORS = {
  "The Telmeret": "#4c7a3d", "The Fishery": "#2e6f95", "Faculty": "#6e4a8e", "Riverkeep": "#8a6a2e",
  "Disciplinary Committee": "#9c3b3b", "Student Council": "#a9741c", "The Spirit Beach": "#2a7d75",
  "Dock taskforce": "#4b5563", "House Uidih": "#6b2d5c", "The Spaedell": "#3d5a80", "Family": "#a0522d", "The Shadow": "#3b3631"
};
const DEFAULT_SECTIONS = [
  { id: "s1", name: "Windylyne", q: "t:windylyne", depth: 3 },
  { id: "s2", name: "Riverkeep", q: "t:riverkeep", depth: 0 },
  { id: "s3", name: "The Spirit Beach", q: 't:"the spirit beach"', depth: 0 }
];

/* ------------------------------------------------------------------ data */

const setting = k => game.settings.get(MOD, k);
export const wwJournal = (kind = "main") => game.journal?.find(j => j.getFlag(MOD, "whoswho") === kind) ?? null;
const pageFlags = p => p?.flags?.[MOD]?.[FLAG] ?? {};
const strip = html => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const initials = s => String(s ?? "").split(/\s+/).filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase();
const charName = u => u?.character?.name ?? u?.name ?? "Someone";

function responsibleGM() {
  return game.users.filter(u => u.isGM && u.active).sort((a, b) => (a.id > b.id ? 1 : -1))[0];
}
const iAmResponsibleGM = () => responsibleGM()?.id === game.user.id;

/** Can players see this page? (Observer on the page, or inherited from the journal.) */
function revealed(page) {
  const lvl = page.ownership?.default ?? -1;
  if (lvl === -1) return (page.parent?.ownership?.default ?? NONE) >= OBSERVER;
  return lvl >= OBSERVER;
}
const canSee = page => game.user.isGM || page.testUserPermission(game.user, "OBSERVER");

function actorImg(actorId) {
  const a = actorId ? game.actors?.get(actorId) : null;
  return a ? (a.flags?.theatre?.baseinsert || a.img) : "";
}

/** Everything the window needs, read fresh from the journal. Only what this user may see. */
export function readAll() {
  const j = wwJournal();
  const npcs = [], groups = [];
  if (!j) return { npcs, groups };
  for (const page of j.pages.contents.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))) {
    const f = pageFlags(page);
    if (!f.kind || !canSee(page)) continue;
    const base = { id: page.id, page, name: page.name, about: page.text?.content ?? "", hidden: !revealed(page), notes: Array.isArray(f.notes) ? f.notes : [] };
    if (f.kind === "npc") {
      const img = f.img || actorImg(f.actorId);
      npcs.push({ ...base, short: f.short || page.name, img: img && !/mystery-man/.test(img) ? img : "", tagline: f.tagline ?? "", quote: f.quote ?? "",
        tags: Array.isArray(f.tags) ? f.tags : [], main: Array.isArray(f.main) ? f.main : null, major: !!f.major, actorId: f.actorId ?? "" });
    } else if (f.kind === "group") {
      groups.push({ ...base, icon: f.icon ?? "", color: f.color || "#5c5548", motto: f.motto ?? "", members: Array.isArray(f.members) ? f.members : [] });
    }
  }
  return { npcs, groups };
}

const gmNote = id => wwJournal("gm")?.getFlag(MOD, "notes")?.[id] ?? "";

async function ensureJournals() {
  if (!game.user.isGM) return;
  if (!wwJournal()) await JournalEntry.create({ name: "Who's Who", ownership: { default: OBSERVER }, flags: { [MOD]: { whoswho: "main" } } });
  if (!wwJournal("gm")) await JournalEntry.create({ name: "Who's Who (GM notes)", ownership: { default: NONE }, flags: { [MOD]: { whoswho: "gm" } } });
}

const textContent = about => (about ? String(about).split(/\n{2,}/).map(p => `<p>${esc(p)}</p>`).join("") : "");

export async function createNPC(data = {}) {
  await ensureJournals();
  const j = wwJournal();
  const flags = { kind: "npc", img: data.img ?? "", short: data.short ?? "", tagline: data.tagline ?? "", quote: data.quote ?? "",
    tags: data.tags ?? [], main: data.main ?? null, major: !!data.major, actorId: data.actorId ?? "", notes: [] };
  const [page] = await j.createEmbeddedDocuments("JournalEntryPage", [{
    name: data.name || "New NPC", type: "text", text: { content: data.content ?? textContent(data.about), format: 1 },
    ownership: { default: data.hidden === false ? OBSERVER : NONE }, flags: { [MOD]: { [FLAG]: flags } }
  }]);
  return page;
}

export async function createGroup(data = {}) {
  await ensureJournals();
  const j = wwJournal();
  const flags = { kind: "group", icon: data.icon ?? "", color: data.color ?? "#5c5548", motto: data.motto ?? "", members: data.members ?? [], notes: [] };
  const [page] = await j.createEmbeddedDocuments("JournalEntryPage", [{
    name: data.name || "New group", type: "text", text: { content: data.content ?? textContent(data.about), format: 1 },
    ownership: { default: data.hidden === true ? NONE : OBSERVER }, flags: { [MOD]: { [FLAG]: flags } }
  }]);
  return page;
}

/** Make NPC pages from actors (dropped on the window). Skips actors that already have one. */
export async function addActors(actors) {
  const have = new Set(readAll().npcs.map(n => n.actorId).filter(Boolean));
  const out = [];
  for (const a of actors) {
    if (!a || have.has(a.id)) continue;
    out.push(await createNPC({ name: a.name, actorId: a.id, img: a.flags?.theatre?.baseinsert || a.img }));
    have.add(a.id);
  }
  return out;
}

const normName = v => String(v ?? "").toLowerCase().replace(/^(lord|lady|professor|prof\.|sir|dame)\s+/, "").trim();
/** The world actor that goes with an NPC name ("Lord X" matches "X", "Garmi" matches "Garmi, Owner of..."). */
function matchActor(name) {
  const want = normName(name);
  if (!want) return null;
  return game.actors?.find(a => normName(a.name) === want) ?? game.actors?.find(a => normName(a.name).startsWith(`${want},`)) ?? null;
}

/**
 * Add NPCs, groups, tags and colours in one go. Used by the starter import and the Import Encounter Zip macro.
 * data: { npcs: [{ name, actor?, actorId?, img?, short?, tagline?, quote?, about? | html?, tags?, main?, major?, hidden? }],
 *         groups: [{ name, color?, icon?, motto?, about? | html?, members: [{ name, role? }], hidden? }],
 *         tree: { tag: parentTag }, colors: { tag: "#hex" } }
 * An NPC links to the actor named in `actor` (or with its own name); a linked actor supplies the portrait unless `img` is set.
 * NPCs start hidden unless hidden is false; groups start revealed unless hidden is true.
 * Entries whose name is already in the Who's Who are skipped, or updated in place with { replace: true } (party notes kept).
 * Returns a record for undoEntries().
 */
export async function importEntries(data = {}, { replace = false, actorIds = {} } = {}) {
  if (!game.user.isGM) throw new Error("Only the GM can import into the Who's Who.");
  await ensureJournals();
  const j = wwJournal();
  const rec = { created: [], replaced: [], tree: {}, colors: {}, made: 0, updated: 0, skipped: 0 };
  const pagesOf = kind => j.pages.contents.filter(p => pageFlags(p).kind === kind);
  const npcId = new Map(pagesOf("npc").map(p => [p.name.toLowerCase(), p.id]));
  const findNpc = name => npcId.get(String(name).toLowerCase()) ?? pagesOf("npc").find(p => normName(p.name) === normName(name))?.id;
  const content = x => x.html ?? (x.about != null ? textContent(x.about) : undefined);

  const upsert = async (kind, x, flags, create) => {
    const old = pagesOf(kind).find(p => p.name.toLowerCase() === x.name.toLowerCase());
    if (old && !replace) { rec.skipped++; return old; }
    if (old) {
      rec.replaced.push(old.toObject());
      const ch = { [`flags.${MOD}.${FLAG}`]: flags };
      if (content(x) !== undefined) ch["text.content"] = content(x);
      if (x.hidden != null) ch["ownership.default"] = x.hidden ? NONE : OBSERVER;
      await old.update(ch);
      rec.updated++;
      return old;
    }
    const p = await create();
    rec.created.push(p.id); rec.made++;
    return p;
  };

  for (const n of data.npcs ?? []) {
    if (!n?.name) continue;
    const actor = (n.actorId && game.actors?.get(n.actorId)) || (n.actor && actorIds[n.actor] && game.actors?.get(actorIds[n.actor])) || matchActor(n.actor || n.name);
    const flags = { img: actor && !n.img ? "" : (n.img ?? ""), short: n.short ?? "", tagline: n.tagline ?? "", quote: n.quote ?? "",
      tags: n.tags ?? [], main: n.main ?? null, major: !!n.major, actorId: actor?.id ?? "" };
    const page = await upsert("npc", n, flags, () => createNPC({ ...n, ...flags, content: content(n) }));
    npcId.set(n.name.toLowerCase(), page.id);
  }
  for (const g of data.groups ?? []) {
    if (!g?.name) continue;
    const members = (g.members ?? []).map(m => ({ id: m.id ?? findNpc(m.name), role: m.role ?? "" })).filter(m => m.id);
    const icon = g.icon && ICONS[g.icon] ? `svg:${g.icon}` : (g.icon ?? "");
    const flags = { icon, color: g.color ?? "#5c5548", motto: g.motto ?? "", members };
    await upsert("group", g, flags, () => createGroup({ ...g, ...flags, content: content(g) }));
  }
  // Tags: add parents and colours, remembering what they were so undo can put them back.
  const tree = setting("wwTree") ?? {}, colors = setting("wwTagColors") ?? {};
  for (const [t, parent] of Object.entries(data.tree ?? {})) if (tree[t] !== parent) { rec.tree[t] = tree[t] ?? null; tree[t] = parent; }
  for (const [t, c] of Object.entries(data.colors ?? {})) if (colors[t] !== c) { rec.colors[t] = colors[t] ?? null; colors[t] = c; }
  if (Object.keys(rec.tree).length) await game.settings.set(MOD, "wwTree", tree);
  if (Object.keys(rec.colors).length) await game.settings.set(MOD, "wwTagColors", colors);
  return rec;
}

/** Reverse an importEntries() record: delete what it made, put back what it replaced, restore tag parents and colours. */
export async function undoEntries(rec) {
  const j = wwJournal();
  if (!j || !rec) return 0;
  let n = 0;
  for (const id of rec.created ?? []) { const p = j.pages.get(id); if (p) { await p.delete(); n++; } }
  for (const old of rec.replaced ?? []) {
    const p = j.pages.get(old._id);
    if (p) await p.update({ name: old.name, "text.content": old.text?.content ?? "", "ownership.default": old.ownership?.default ?? NONE, [`flags.${MOD}.${FLAG}`]: old.flags?.[MOD]?.[FLAG] ?? {} });
    else await j.createEmbeddedDocuments("JournalEntryPage", [old], { keepId: true });
    n++;
  }
  const restore = async (key, saved) => {
    if (!Object.keys(saved ?? {}).length) return;
    const cur = setting(key) ?? {};
    for (const [t, v] of Object.entries(saved)) { if (v == null) delete cur[t]; else cur[t] = v; }
    await game.settings.set(MOD, key, cur);
  };
  await restore("wwTree", rec.tree);
  await restore("wwTagColors", rec.colors);
  return n;
}

/** Image paths the Who's Who uses (so the encounter macro's undo doesn't blank them). */
export const imagesInUse = () => (wwJournal()?.pages.contents ?? []).flatMap(p => [pageFlags(p).img, pageFlags(p).icon]).filter(Boolean);

/** One-time import of the NPCs drafted with Cloux (data/whos-who-starter.json). */
export async function importStarter() {
  const res = await fetch(`modules/${MOD}/data/whos-who-starter.json`);
  const data = await res.json();
  const nameOf = Object.fromEntries(data.npcs.map(n => [n.key, n.name]));
  const rec = await importEntries({ npcs: data.npcs, groups: data.groups.map(g => ({ ...g, members: g.members.map(m => ({ name: nameOf[m.key], role: m.role })) })) });
  ui.notifications.info(`Who's Who: imported ${rec.made} NPCs and groups${rec.skipped ? ` (${rec.skipped} already there)` : ""}. NPCs the party hasn't met start hidden.`);
}

async function addNote(pageId, text, user = game.user) {
  const page = wwJournal()?.pages.get(pageId);
  if (!page || !text?.trim() || !page.testUserPermission(user, "OBSERVER")) return;
  const notes = [...(pageFlags(page).notes ?? []), { uid: user.id, who: charName(user), text: text.trim().slice(0, 2000), ts: Date.now() }];
  await page.update({ [`flags.${MOD}.${FLAG}.notes`]: notes });
}
async function deleteNote(pageId, ts, user = game.user) {
  const page = wwJournal()?.pages.get(pageId);
  if (!page) return;
  const notes = (pageFlags(page).notes ?? []).filter(n => !(n.ts === ts && (user.isGM || n.uid === user.id)));
  await page.update({ [`flags.${MOD}.${FLAG}.notes`]: notes });
}
function requestNote(op, pageId, payload) {
  if (game.user.isGM) return op === "add" ? addNote(pageId, payload) : deleteNote(pageId, payload);
  if (!responsibleGM()) return ui.notifications.warn("Party notes can only be saved while the GM is connected.");
  game.socket.emit(SOCKET, { type: "wwNote", op, pageId, payload, uid: game.user.id });
}

/* ------------------------------------------------------------------ search */

const KEYS = { n: "name", name: "name", at: "tag", place: "tag", f: "tag", faction: "tag", t: "tag", tag: "tag", g: "group", group: "group",
  d: "desc", desc: "desc", note: "note", notes: "note", is: "is", has: "has" };
const WORDS = { name: "the name", tag: "a tag", group: "a group they belong to", desc: "the description", note: "a party note", bare: "the name, tagline or a party note" };

export function parseQuery(raw) {
  const re = /(-?)(?:([a-z]+):)?("[^"]*"?|\S+)/gi;
  const groups = [[]], warns = [];
  let m;
  while ((m = re.exec(raw ?? ""))) {
    const neg = !!m[1];
    const key = m[2] ? m[2].toLowerCase() : null;
    let val = m[3].replace(/^"|"$/g, "").toLowerCase();
    if (!key && !neg && val === "or") { groups.push([]); continue; }
    if (!val) continue;
    let field = key ? KEYS[key] : "bare";
    if (key && !field) { warns.push(`Unknown keyword “${key}:” was searched as plain text.`); field = "bare"; val = `${key}:${val}`; }
    if (field === "is" && !["major", "hidden"].includes(val)) { warns.push(`“is:${val}” isn't a thing. Try is:major or is:hidden.`); continue; }
    if (field === "has" && !["note", "notes", "portrait"].includes(val)) { warns.push(`“has:${val}” isn't a thing. Try has:note or has:portrait.`); continue; }
    groups[groups.length - 1].push({ neg, field, val });
  }
  const clauses = groups.filter(g => g.length);
  const say = t => {
    if (t.field === "is") return (t.neg ? "they aren't " : "they're ") + t.val;
    if (t.field === "has") return (t.neg ? "they have no " : "they have a ") + t.val.replace(/s$/, "");
    return `${WORDS[t.field]}${t.neg ? " doesn't include" : " includes"} “${t.val}”`;
  };
  return { clauses, warns, text: clauses.map(c => c.map(say).join(" and ")).join(", or ") };
}

function termMatches(x, t, ctx) {
  const has = s => String(s ?? "").toLowerCase().includes(t.val);
  const notes = x.notes.map(n => n.text).join(" ");
  let ok;
  switch (t.field) {
    case "name": ok = has(`${x.name} ${x.short}`); break;
    case "tag": ok = ctx.eff(x).some(g => g.toLowerCase().includes(t.val)); break;
    case "group": ok = ctx.groups.some(gr => gr.name.toLowerCase().includes(t.val) && gr.members.some(m => m.id === x.id)); break;
    case "desc": ok = has(`${x.tagline} ${x.quote} ${strip(x.about)}`); break;
    case "note": ok = has(notes); break;
    case "is": ok = t.val === "major" ? x.major : x.hidden; break;
    case "has": ok = t.val === "portrait" ? !!x.img : !!notes; break;
    default: ok = has(`${x.name} ${x.short} ${x.tagline} ${notes}`);
  }
  return t.neg ? !ok : ok;
}
export const matchesQuery = (x, pq, ctx) => !pq.clauses.length || pq.clauses.some(c => c.every(t => termMatches(x, t, ctx)));

/** The tag tree: parent lookups and the effective tags (own tags plus everything above them). */
export function makeTree(parents) {
  const PAR = parents ?? {};
  const anc = t => { const out = []; let p = PAR[t]; while (p && !out.includes(p) && out.length < 12) { out.push(p); p = PAR[p]; } return out; };
  const cache = new Map();
  const eff = x => { if (!cache.has(x.id)) cache.set(x.id, [...new Set([...x.tags, ...x.tags.flatMap(anc)])]); return cache.get(x.id); };
  return { PAR, anc, eff, kids: (t, all) => all.filter(c => PAR[c] === t) };
}

/* ------------------------------------------------------------------ the window */

const svgIcon = (d, size = "58%", sw = 1.6) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" style="width:${size};height:${size}" aria-hidden="true"><path d="${esc(d)}"></path></svg>`;
const chevron = open => `<i class="fas fa-chevron-${open ? "down" : "right"}"></i>`;

export class WhosWho extends Application {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "f2f-whos-who", title: "Who's Who", classes: ["f2f-ww-app"],
      width: 1000, height: 720, resizable: true, popOut: true, dragDrop: [{ dropSelector: ".f2f-ww" }]
    });
  }

  constructor(...args) {
    super(...args);
    this.q = ""; this.help = false; this.sel = null; this.from = null; this.editing = false; this.panel = null; this.draft = "";
  }

  get closed() { try { return setting("wwClosed") ?? {}; } catch (e) { return {}; } }

  /** Everything derived for one render. */
  _baseModel() {
    const isGM = game.user.isGM;
    const { npcs, groups } = readAll();
    const tree = makeTree(setting("wwTree"));
    const colors = setting("wwTagColors") ?? {};
    const allTags = [...new Set([...npcs.flatMap(n => n.tags), ...Object.keys(tree.PAR), ...Object.values(tree.PAR)])].filter(Boolean);
    const colorOf = x => { for (const t of tree.eff(x)) if (colors[t]) return colors[t]; return NEUTRAL; };
    const ctx = { eff: tree.eff, groups };
    const pq = parseQuery(this.q);
    const vis = npcs.filter(x => matchesQuery(x, pq, ctx));
    return { isGM, npcs, groups, tree, colors, allTags, colorOf, ctx, pq, vis };
  }

  tile(x, m) {
    const on = this.sel?.kind === "npc" && this.sel.id === x.id;
    const face = x.img ? `<img src="${esc(x.img)}" alt="">` : `<div class="ini">${esc(initials(x.short))}</div>`;
    return `<a class="ww-tile${on ? " on" : ""}${x.major ? " major" : ""}${x.hidden ? " hidden" : ""}" data-act="npc" data-id="${x.id}" title="${esc(x.name)}" draggable="${m.isGM}">
      <div class="pic">${face}${x.hidden ? '<span class="hid">Hidden</span>' : ""}</div>
      <div class="bar" style="background:${esc(m.colorOf(x))}"></div>
      <div class="nm">${esc(x.short)}</div><div class="tl">${esc(x.tagline)}</div></a>`;
  }

  groupFace(g, m, big = false) {
    if (g.icon?.startsWith("svg:") && ICONS[g.icon.slice(4)]) return `<div class="gicon" style="background:${esc(g.color)}">${svgIcon(ICONS[g.icon.slice(4)], big ? "60%" : "58%", big ? 1.5 : 1.6)}</div>`;
    if (g.icon) return `<div class="gicon img" style="background:${esc(g.color)}"><img src="${esc(g.icon)}" alt=""></div>`;
    const byId = new Map(m.npcs.map(n => [n.id, n]));
    const faces = g.members.map(mm => byId.get(mm.id)).filter(Boolean).slice(0, 4);
    while (faces.length < 4) faces.push(null);
    return `<div class="gmosaic" style="background:${esc(g.color)}">${faces.map(f => `<div>${f ? (f.img ? `<img src="${esc(f.img)}" alt=""${f.hidden ? ' class="dim"' : ""}>` : `<span>${esc(initials(f.short))}</span>`) : ""}</div>`).join("")}</div>`;
  }

  /** Sections, nested along the tag tree. Returns HTML. */
  sectionsHTML(m) {
    const closed = this.closed;
    const placed = new Set();
    const once = setting("wwOnce");
    const secs = [...(setting("wwSections") ?? []), { id: "_rest", name: "Everyone else", q: "", depth: 0 }];
    let html = "";
    const plural = k => `${k} ${k === 1 ? "NPC" : "NPCs"}`;
    const emit = (key, name, level, members, tag, depthLeft) => {
      let rest = members; const subs = [];
      if (tag && depthLeft > 0) {
        for (const c of m.tree.kids(tag, m.allTags)) {
          const cm = rest.filter(x => m.tree.eff(x).includes(c));
          if (cm.length) { subs.push([c, cm]); rest = rest.filter(x => !cm.includes(x)); }
        }
      }
      if (level > 0 && !rest.length && subs.length === 1) return emit(`${key}/${subs[0][0]}`, `${name} › ${subs[0][0]}`, level, subs[0][1], subs[0][0], depthLeft - 1);
      const open = !closed[key];
      html += `<section class="ww-sec lvl${Math.min(level, 3)}" style="margin-left:${level * 14}px">
        <h3><a data-act="fold" data-key="${esc(key)}">${chevron(open)} <span class="sn">${esc(name)}</span> <span class="sc">${plural(members.length)}</span></a></h3>`;
      if (open) {
        const its = rest.slice().sort((a, b) => b.major - a.major);
        if (its.length) html += `<div class="ww-grid">${its.map(x => this.tile(x, m)).join("")}</div>`;
        html += "</section>";
        subs.forEach(([c, cm]) => emit(`${key}/${c}`, c, level + 1, cm, c, depthLeft - 1));
      } else html += "</section>";
    };
    for (const sec of secs) {
      const sq = parseQuery(sec.q);
      let members = sec.id === "_rest" ? m.vis.filter(x => !placed.has(x.id)) : (sq.clauses.length ? m.vis.filter(x => matchesQuery(x, sq, m.ctx)) : []);
      if (once) members = members.filter(x => !placed.has(x.id));
      members.forEach(x => placed.add(x.id));
      if (!members.length) continue;
      const one = sq.clauses.length === 1 && sq.clauses[0].length === 1 && sq.clauses[0][0].field === "tag" && !sq.clauses[0][0].neg
        ? m.allTags.find(t => t.toLowerCase() === sq.clauses[0][0].val) : null;
      emit(sec.id, sec.name || "Untitled section", 0, members, one, Number(sec.depth) || 0);
    }
    return html;
  }

  groupsHTML(m) {
    const q = this.q.trim();
    const terms = m.pq.clauses.flat().filter(t => !t.neg && (t.field === "bare" || t.field === "group")).map(t => t.val);
    const list = m.groups.filter(g => !q || terms.some(v => g.name.toLowerCase().includes(v)));
    if (!list.length) return "";
    const tiles = list.map(g => {
      const n = g.members.filter(mm => m.npcs.some(x => x.id === mm.id)).length;
      const on = this.sel?.kind === "group" && this.sel.id === g.id;
      return `<a class="ww-tile group${on ? " on" : ""}${g.hidden ? " hidden" : ""}" data-act="group" data-id="${g.id}" title="${esc(g.name)}">
        <div class="pic">${this.groupFace(g, m)}${g.hidden ? '<span class="hid">Hidden</span>' : ""}</div>
        <div class="bar" style="background:${esc(g.color)}"></div>
        <div class="nm">${esc(g.name)}</div><div class="tl">${n} ${n === 1 ? "member" : "members"}</div></a>`;
    }).join("");
    return `<section class="ww-sec lvl0"><h3><span class="sn">Groups</span></h3><div class="ww-grid">${tiles}</div></section>`;
  }

  notesHTML(id, notes) {
    const list = notes.map(n => `<div class="ww-note"><b>${esc(n.who)}:</b> ${esc(n.text)}${game.user.isGM || n.uid === game.user.id ? `<a class="x" data-act="delnote" data-id="${id}" data-ts="${n.ts}" title="Delete this note">×</a>` : ""}</div>`).join("");
    return `<div class="ww-notes"><h4>Party notes <span>Shared by the whole party. Anyone can add.</span></h4>
      ${list || '<p class="none">No notes yet. Anything one of you adds, everyone sees.</p>'}
      <textarea class="ww-draft" rows="2" placeholder="Add a note as ${esc(charName(game.user))}">${esc(this.draft)}</textarea>
      <button type="button" data-act="addnote" data-id="${id}">Add note</button></div>`;
  }

  async npcCard(x, m) {
    const main = (x.main ?? x.tags.slice(0, 2)).filter(t => x.tags.includes(t));
    const others = x.tags.filter(t => !main.includes(t));
    const crumbTag = [...main, ...x.tags].find(t => m.tree.anc(t).length);
    const crumb = crumbTag ? [...m.tree.anc(crumbTag).reverse(), crumbTag].join(" › ") : "";
    const memberOf = m.groups.filter(g => g.members.some(mm => mm.id === x.id));
    const about = await TextEditor.enrichHTML(x.about, { async: true, secrets: m.isGM });
    const back = this.from ? m.groups.find(g => g.id === this.from) : null;
    if (this.editing && m.isGM) return this.npcForm(x, m);
    return `<div class="ww-card">
      ${back ? `<a class="ww-back" data-act="group" data-id="${back.id}">‹ Back to ${esc(back.name)}</a>` : ""}
      <div class="head"><a class="portrait" data-act="popout" style="border-color:${esc(m.colorOf(x))}" title="Show the full picture">${x.img ? `<img src="${esc(x.img)}" alt="">` : `<div class="ini">${esc(initials(x.short))}</div>`}</a>
        <div class="who"><h2>${esc(x.name)}</h2><blockquote>${x.quote ? `“${esc(x.quote)}”` : `<span class="ph">${esc(x.tagline)}</span>`}</blockquote>
          <div class="chips">${main.map(t => `<a class="chip" data-act="findtag" data-tag="${esc(t)}" style="${m.colors[t] ? `background:${esc(m.colors[t])};color:#fff` : ""}">${esc(t)}</a>`).join("")}</div></div>
        <a class="close" data-act="close" title="Close">×</a></div>
      ${crumb ? `<div class="crumb">${esc(crumb)}</div>` : ""}
      <div class="about">${about || ""}</div>
      ${others.length ? `<div class="others">${others.map(t => `<a data-act="findtag" data-tag="${esc(t)}">#${esc(t)}</a>`).join("")}</div>` : ""}
      ${memberOf.length ? `<div class="memberof">Member of ${memberOf.map(g => { const r = g.members.find(mm => mm.id === x.id)?.role; return `<a class="chip" data-act="group" data-id="${g.id}">${esc(g.name)}${r ? ` · ${esc(r)}` : ""}</a>`; }).join("")}</div>` : ""}
      ${this.notesHTML(x.id, x.notes)}
      ${m.isGM ? `<div class="ww-gm"><span class="lbl">GM only</span>
        <div class="row"><button type="button" data-act="reveal" data-id="${x.id}">${x.hidden ? "Reveal to players" : "Hide from players"}</button>
        <button type="button" data-act="show" data-id="${x.id}">Show card to everyone</button>
        <button type="button" data-act="edit">Edit</button>
        <button type="button" data-act="journal" data-id="${x.id}">Open journal page</button></div>
        <label>GM notes (players never see these)<textarea class="ww-gmnote" data-id="${x.id}" rows="3">${esc(gmNote(x.id))}</textarea></label></div>` : ""}
    </div>`;
  }

  npcForm(x, m) {
    const main = x.main ?? x.tags.slice(0, 2);
    return `<form class="ww-card ww-form" data-kind="npc" data-id="${x.id}">
      <div class="head"><h2>Edit ${esc(x.name)}</h2><a class="close" data-act="cancel" title="Cancel">×</a></div>
      <label>Name<input name="name" value="${esc(x.name)}"></label>
      <label>Short name on the tile <span class="hint">(optional)</span><input name="short" value="${esc(x.short === x.name ? "" : x.short)}"></label>
      <label>Portrait<span class="pick"><input name="img" value="${esc(pageFlags(x.page).img ?? "")}" placeholder="${esc(x.actorId ? "Uses the linked actor's art" : "Image path")}"><button type="button" data-act="browse" data-field="img"><i class="fas fa-file-import"></i></button></span></label>
      <label>Tagline (under the tile)<input name="tagline" value="${esc(x.tagline)}"></label>
      <label>Quote (under the name on the card)<input name="quote" value="${esc(x.quote)}"></label>
      <label>Tags <span class="hint">comma-separated, most specific place first</span><input name="tags" value="${esc(x.tags.join(", "))}"></label>
      <div class="lbl">Main tags (tap two)</div>
      <div class="chips">${x.tags.map(t => `<a class="chip toggle${main.includes(t) ? " on" : ""}" data-act="maintag" data-tag="${esc(t)}">${esc(t)}</a>`).join("") || '<span class="hint">Add tags above and save first.</span>'}</div>
      <input type="hidden" name="main" value="${esc(JSON.stringify(main))}">
      <label class="check"><input type="checkbox" name="major" ${x.major ? "checked" : ""}> Major NPC (gold frame)</label>
      <p class="hint">The description is the journal page's text: <a data-act="journal" data-id="${x.id}">edit it in the journal</a>.</p>
      <div class="row"><button type="submit" class="primary">Save</button><button type="button" data-act="cancel">Cancel</button><button type="button" class="danger" data-act="delete" data-id="${x.id}">Delete NPC</button></div>
    </form>`;
  }

  async groupCard(g, m) {
    if (this.editing && m.isGM) return this.groupForm(g, m);
    const byId = new Map(m.npcs.map(n => [n.id, n]));
    const roster = g.members.map(mm => ({ x: byId.get(mm.id), role: mm.role })).filter(r => r.x);
    const about = await TextEditor.enrichHTML(g.about, { async: true, secrets: m.isGM });
    return `<div class="ww-card">
      <div class="head"><div class="portrait group">${this.groupFace(g, m, true)}</div>
        <div class="who"><span class="kind">Group</span><h2>${esc(g.name)}</h2>${g.motto ? `<blockquote>“${esc(g.motto)}”</blockquote>` : ""}
          <a class="count" data-act="findgroup" data-name="${esc(g.name)}">${roster.length} ${roster.length === 1 ? "member" : "members"} · show in gallery</a></div>
        <a class="close" data-act="close" title="Close">×</a></div>
      <div class="about">${about || ""}</div>
      <div class="roster">${roster.map(({ x, role }) => `<a class="member${x.hidden ? " hidden" : ""}${x.major ? " major" : ""}" data-act="npc" data-id="${x.id}" data-from="${g.id}">
        <div class="pic">${x.img ? `<img src="${esc(x.img)}" alt="">` : `<div class="ini">${esc(initials(x.short))}</div>`}</div>
        <div><div class="nm">${esc(x.name)}</div><div class="tl">${esc(role || x.tagline)}</div></div>${x.hidden ? '<span class="hid">Hidden</span>' : ""}</a>`).join("")}</div>
      ${this.notesHTML(g.id, g.notes)}
      ${m.isGM ? `<div class="ww-gm"><span class="lbl">GM only</span>
        <p class="hint">Hidden members show only to you. Reveal an NPC and they appear here for everyone.</p>
        <div class="row"><button type="button" data-act="reveal" data-id="${g.id}">${g.hidden ? "Reveal group" : "Hide group"}</button>
        <button type="button" data-act="show" data-id="${g.id}">Show page to everyone</button>
        <button type="button" data-act="edit">Edit</button>
        <button type="button" data-act="journal" data-id="${g.id}">Open journal page</button></div>
        <label>GM notes (players never see these)<textarea class="ww-gmnote" data-id="${g.id}" rows="3">${esc(gmNote(g.id))}</textarea></label></div>` : ""}
    </div>`;
  }

  groupForm(g, m) {
    const opts = m.npcs.slice().sort((a, b) => a.name.localeCompare(b.name));
    const byId = new Map(m.npcs.map(n => [n.id, n]));
    const icon = g.icon ?? "";
    return `<form class="ww-card ww-form" data-kind="group" data-id="${g.id}">
      <div class="head"><h2>Edit ${esc(g.name)}</h2><a class="close" data-act="cancel" title="Cancel">×</a></div>
      <label>Name<input name="name" value="${esc(g.name)}"></label>
      <label>Colour<input type="color" name="color" value="${esc(g.color)}"></label>
      <div class="lbl">Icon</div>
      <div class="icons"><a class="ic${!icon ? " on" : ""}" data-act="icon" data-icon="" title="Member faces" style="background:${esc(g.color)}"><i class="fas fa-th-large"></i></a>
        ${Object.entries(ICONS).map(([k, d]) => `<a class="ic${icon === `svg:${k}` ? " on" : ""}" data-act="icon" data-icon="svg:${k}" title="${k}" style="background:${esc(g.color)}">${svgIcon(d, "24px", 1.7)}</a>`).join("")}
        <button type="button" data-act="browse" data-field="icon">Choose image…</button></div>
      <input type="hidden" name="icon" value="${esc(icon)}">
      <label>Motto or quote <span class="hint">(optional)</span><input name="motto" value="${esc(g.motto)}"></label>
      <div class="lbl">Members and their role in this group</div>
      <div class="members">${g.members.map((mm, i) => `<div class="mrow" data-id="${mm.id}"><span class="nm">${esc(byId.get(mm.id)?.name ?? "(deleted NPC)")}</span>
        <input class="role" value="${esc(mm.role ?? "")}" placeholder="Role (optional)">
        <a data-act="mup" data-i="${i}" title="Move up"><i class="fas fa-arrow-up"></i></a><a data-act="mdown" data-i="${i}" title="Move down"><i class="fas fa-arrow-down"></i></a><a data-act="mdel" data-i="${i}" title="Remove"><i class="fas fa-times"></i></a></div>`).join("")}</div>
      <div class="row"><select class="addmember"><option value="">Add a member…</option>${opts.filter(n => !g.members.some(mm => mm.id === n.id)).map(n => `<option value="${n.id}">${esc(n.name)}</option>`).join("")}</select></div>
      <p class="hint">Tip: drag a face from the gallery onto this form to add them. The description is the journal page's text: <a data-act="journal" data-id="${g.id}">edit it in the journal</a>.</p>
      <div class="row"><button type="submit" class="primary">Save</button><button type="button" data-act="cancel">Cancel</button><button type="button" class="danger" data-act="delete" data-id="${g.id}">Delete group</button></div>
    </form>`;
  }

  sectionsPanel(m) {
    const secs = this._secDraft ??= foundry.utils.deepClone(setting("wwSections") ?? []);
    const tree = this._treeDraft ??= foundry.utils.deepClone(setting("wwTree") ?? {});
    const colors = this._colorDraft ??= foundry.utils.deepClone(setting("wwTagColors") ?? {});
    const T = makeTree(tree);
    const all = [...new Set([...m.allTags, ...Object.keys(tree), ...Object.values(tree)])].filter(Boolean).sort();
    const rows = [];
    const walk = (t, lvl) => { rows.push([t, lvl]); all.filter(c => tree[c] === t).forEach(c => walk(c, lvl + 1)); };
    const inTree = t => tree[t] || all.some(c => tree[c] === t);
    all.filter(t => !tree[t] && inTree(t)).forEach(t => walk(t, 0));
    const loose = all.filter(t => !inTree(t));
    const depthLabel = d => ["No sub-sections", "Split 1 level", "Split 2 levels", "Split 3 levels"][d] ?? "No sub-sections";
    return `<div class="ww-panel-edit">
      <h3>Sections <a class="close" data-act="panelclose" title="Close">×</a></h3>
      <p class="hint"><b>Sections are saved searches</b>, shown in this order. When a section's search is a single tag (like <code>t:windylyne</code>), it can split into nested sub-sections along the tag tree. Anyone who fits no section goes under “Everyone else”.</p>
      ${secs.map((s, i) => `<div class="secrow" data-i="${i}"><input class="sname" value="${esc(s.name)}" placeholder="Section name"><input class="sq" value="${esc(s.q)}" placeholder="search, e.g. t:college">
        <a class="depth" data-act="sdepth" data-i="${i}">${depthLabel(Number(s.depth) || 0)}</a>
        <a data-act="sup" data-i="${i}" title="Move up"><i class="fas fa-arrow-up"></i></a><a data-act="sdown" data-i="${i}" title="Move down"><i class="fas fa-arrow-down"></i></a><a data-act="sdel" data-i="${i}" title="Delete"><i class="fas fa-times"></i></a></div>`).join("")}
      <div class="row"><button type="button" data-act="sadd">+ Add section</button>
        <label class="check"><input type="checkbox" class="once" ${setting("wwOnce") ? "checked" : ""}> Show each NPC only in the first section that fits</label></div>
      <h3>Tag tree and colours</h3>
      <p class="hint">A tag counts as everything above it: an NPC tagged <i>The Fishery</i> also counts as College, The Rock and Windylyne. Change a parent to move its whole branch. A colour paints the bar under the faces that have that tag (or a tag below it).</p>
      <div class="tree">${[...rows, ...(loose.length ? [["", -1]] : []), ...loose.map(t => [t, 0])].map(([t, lvl]) => lvl < 0 ? '<div class="lbl">Other tags (not in the tree yet)</div>' : `<div class="trow" style="padding-left:${lvl * 16}px" data-tag="${esc(t)}"><span class="tn">${esc(t)}</span>
        <input type="color" class="tcolor" value="${esc(colors[t] || "#9a917f")}" title="Colour">${colors[t] ? `<a data-act="nocolor" data-tag="${esc(t)}" title="No colour"><i class="fas fa-eraser"></i></a>` : ""}
        <select class="tparent"><option value="">(top level)</option>${all.filter(o => o !== t && !T.anc(o).includes(t)).map(o => `<option value="${esc(o)}"${tree[t] === o ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></div>`).join("")}
      <div class="row"><input class="newtag" placeholder="New tag"><button type="button" data-act="tadd">Add tag</button></div></div>
      <div class="row"><button type="button" class="primary" data-act="psave">Save sections and tags</button><button type="button" data-act="panelclose">Cancel</button></div>
    </div>`;
  }

  async _renderInner() {
    const m = this.model();
    if (this.sel) {
      const ok = this.sel.kind === "npc" ? m.npcs.some(x => x.id === this.sel.id) : m.groups.some(g => g.id === this.sel.id);
      if (!ok) { this.sel = null; this.editing = false; }
    }
    let panel = "";
    if (this.panel === "sections" && m.isGM) panel = this.sectionsPanel(m);
    else if (this.sel?.kind === "npc") panel = await this.npcCard(m.npcs.find(x => x.id === this.sel.id), m);
    else if (this.sel?.kind === "group") panel = await this.groupCard(m.groups.find(g => g.id === this.sel.id), m);
    const total = m.npcs.length;
    const readback = m.pq.clauses.length ? `${m.vis.length} ${m.vis.length === 1 ? "NPC" : "NPCs"} where ${esc(m.pq.text)}.` : `All ${total} ${total === 1 ? "NPC" : "NPCs"} your party has met. Type to search.`;
    const ex = [["cook", "Plain words search names, taglines and party notes"], ["t:darktown", "A tag, including everything inside it (t:college)"],
      ["g:lords", "Members of a group"], ["d:frederick", "Anywhere in the tagline, quote or description"], ["note:snacks", "Your party's notes only"],
      ["is:major", "Major characters only"], ["has:note", "NPCs with a party note (has:portrait)"], ["t:faculty -d:teaches", "A minus sign excludes"],
      ["t:city or t:riverkeep", "“or” between terms"], ['t:"student council"', "Quotes for phrases"]];
    if (m.isGM) ex.push(["is:hidden", "GM only: not yet revealed"]);
    const empty = !m.vis.length && !m.groups.length;
    const starter = m.isGM && !total ? `<div class="ww-empty"><p>The Who's Who is empty. Drag actors (or a whole actor folder) onto this window to add them, click <b>+ NPC</b>, or import the NPCs we drafted together.</p><button type="button" data-act="starter">Import the starter NPCs</button></div>` : "";
    return $(`<div class="f2f-ww">
      <div class="ww-top">
        <label class="ww-search"><i class="fas fa-search"></i><input type="search" value="${esc(this.q)}" placeholder="Search, e.g. cook   or   t:fishery is:major" aria-label="Search"></label>
        <div class="ww-under"><span class="rb">${readback}</span>
          <a data-act="help" class="tips">Search tips ${chevron(this.help)}</a>
          ${m.isGM ? `<a data-act="sections" class="gmbtn">Edit sections</a><a data-act="newnpc" class="gmbtn">+ NPC</a><a data-act="newgroup" class="gmbtn">+ Group</a>` : ""}</div>
        ${m.pq.warns.length ? `<div class="warn">${esc(m.pq.warns.join(" "))}</div>` : ""}
        ${this.help ? `<div class="ww-help">${ex.map(([e, w]) => `<div><a data-act="example" data-q="${esc(e)}"><code>${esc(e)}</code></a> ${esc(w)}</div>`).join("")}</div>` : ""}
      </div>
      <div class="ww-body">
        <div class="ww-gallery">${starter}${this.groupsHTML(m)}${this.sectionsHTML(m)}${empty && !starter ? '<p class="none">Nobody matches.</p>' : ""}</div>
        ${panel ? `<div class="ww-panel">${panel}</div>` : ""}
      </div>
    </div>`);
  }

  async _render(...args) {
    const el = this.element?.[0];
    const keep = el ? { g: el.querySelector(".ww-gallery")?.scrollTop, p: el.querySelector(".ww-panel")?.scrollTop, focus: document.activeElement?.closest?.(".f2f-ww") ? document.activeElement.className : null } : null;
    if (el) { const d = el.querySelector(".ww-draft"); if (d) this.draft = d.value; }
    await super._render(...args);
    const root = this.element?.[0];
    if (root && keep) {
      const g = root.querySelector(".ww-gallery"), p = root.querySelector(".ww-panel");
      if (g && keep.g != null) g.scrollTop = keep.g;
      if (p && keep.p != null) p.scrollTop = keep.p;
    }
  }

  refresh() { if (this.rendered) this.render(false); }

  open(kind, id) { this.sel = { kind, id }; this.editing = false; this.panel = null; this.draft = ""; }

  activateListeners(html) {
    super.activateListeners(html);
    const root = html[0];
    const search = root.querySelector(".ww-search input");
    search?.addEventListener("input", () => {
      this.q = search.value;
      clearTimeout(this._qt);
      this._qt = setTimeout(async () => {
        await this.render(false);
        const s = this.element?.[0]?.querySelector(".ww-search input");
        if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
      }, 250);
    });
    root.querySelectorAll(".ww-gmnote").forEach(t => t.addEventListener("change", async () => {
      await ensureJournals();
      await wwJournal("gm")?.setFlag(MOD, `notes.${t.dataset.id}`, t.value);
    }));
    root.querySelector(".ww-draft")?.addEventListener("input", ev => (this.draft = ev.target.value));
    root.addEventListener("click", ev => this._onClick(ev));
    root.querySelector(".addmember")?.addEventListener("change", ev => {
      if (!ev.target.value) return;
      this._formMembers(root, list => list.push({ id: ev.target.value, role: "" }));
    });
    const form = root.querySelector("form.ww-form");
    form?.addEventListener("submit", ev => { ev.preventDefault(); this._saveForm(form); });
    root.querySelectorAll(".ww-tile[draggable=true]").forEach(t => t.addEventListener("dragstart", ev => {
      ev.dataTransfer.setData("text/plain", JSON.stringify({ type: "f2fWhosWho", id: t.dataset.id }));
    }));
    // Sections panel inputs edit the drafts in place (saved with the Save button).
    root.querySelectorAll(".secrow").forEach(r => {
      const i = Number(r.dataset.i);
      r.querySelector(".sname").addEventListener("input", ev => (this._secDraft[i].name = ev.target.value));
      r.querySelector(".sq").addEventListener("input", ev => (this._secDraft[i].q = ev.target.value));
    });
    root.querySelectorAll(".trow").forEach(r => {
      const t = r.dataset.tag;
      r.querySelector(".tparent").addEventListener("change", ev => { this._treeDraft[t] = ev.target.value; this.refresh(); });
      r.querySelector(".tcolor").addEventListener("change", ev => { this._colorDraft[t] = ev.target.value; this.refresh(); });
    });
  }

  /** Keep edits typed into a group form while its member list changes. */
  _formMembers(root, change) {
    const form = root.querySelector("form.ww-form[data-kind=group]");
    if (!form) return;
    const list = [...form.querySelectorAll(".mrow")].map(r => ({ id: r.dataset.id, role: r.querySelector(".role").value }));
    change(list);
    this._groupDraft = { ...this._readGroupForm(form), members: list };
    this._renderGroupDraft();
  }
  _readGroupForm(form) {
    const fd = new FormData(form);
    return { name: fd.get("name"), color: fd.get("color"), icon: fd.get("icon"), motto: fd.get("motto"),
      members: [...form.querySelectorAll(".mrow")].map(r => ({ id: r.dataset.id, role: r.querySelector(".role").value })) };
  }
  async _renderGroupDraft() {
    // Re-draw the form from the unsaved draft (see model()).
    this._draftOverride = this._groupDraft;
    await this.render(false);
  }

  async _saveForm(form) {
    const page = wwJournal()?.pages.get(form.dataset.id);
    if (!page) return;
    const fd = new FormData(form);
    if (form.dataset.kind === "npc") {
      const tags = String(fd.get("tags") ?? "").split(",").map(s => s.trim()).filter(Boolean);
      let main = []; try { main = JSON.parse(fd.get("main") || "[]"); } catch (e) { /* keep empty */ }
      main = main.filter(t => tags.includes(t));
      await page.update({ name: fd.get("name") || page.name, [`flags.${MOD}.${FLAG}`]: {
        short: fd.get("short") ?? "", img: fd.get("img") ?? "", tagline: fd.get("tagline") ?? "", quote: fd.get("quote") ?? "",
        tags, main: main.length ? main : null, major: fd.get("major") === "on" } });
    } else {
      const g = this._readGroupForm(form);
      await page.update({ name: g.name || page.name, [`flags.${MOD}.${FLAG}`]: { color: g.color, icon: g.icon, motto: g.motto, members: g.members } });
    }
    this.editing = false; this._draftOverride = null;
    this.refresh();
  }

  async _onClick(ev) {
    const a = ev.target.closest("[data-act]");
    if (!a) return;
    const act = a.dataset.act;
    if (["npc", "group"].includes(act) || a.tagName === "A") ev.preventDefault();
    const root = this.element[0];
    const id = a.dataset.id;
    const page = id ? wwJournal()?.pages.get(id) : null;
    switch (act) {
      case "npc": this.open("npc", id); this.from = a.dataset.from ?? null; return this.refresh();
      case "group": this.open("group", id); this.from = null; return this.refresh();
      case "close": this.sel = null; this.editing = false; this.from = null; return this.refresh();
      case "fold": { const c = { ...this.closed }; c[a.dataset.key] = !c[a.dataset.key]; await game.settings.set(MOD, "wwClosed", c); return this.refresh(); }
      case "help": this.help = !this.help; return this.refresh();
      case "example": this.q = a.dataset.q; return this.refresh();
      case "findtag": this.q = `t:"${a.dataset.tag.toLowerCase()}"`; return this.refresh();
      case "findgroup": this.q = `g:"${a.dataset.name.toLowerCase()}"`; return this.refresh();
      case "addnote": {
        const t = root.querySelector(".ww-draft")?.value ?? "";
        if (!t.trim()) return;
        this.draft = "";
        root.querySelector(".ww-draft").value = "";
        await requestNote("add", id, t);
        return this.refresh();
      }
      case "delnote": return requestNote("del", id, Number(a.dataset.ts));
      case "popout": {
        const x = readAll().npcs.find(n => n.id === this.sel?.id);
        if (x?.img) new ImagePopout(x.img, { title: x.name, shareable: game.user.isGM, uuid: x.page.uuid }).render(true);
        return;
      }
      case "reveal": if (page) await page.update({ "ownership.default": revealed(page) ? NONE : OBSERVER }); return;
      case "show":
        if (page && !revealed(page)) await page.update({ "ownership.default": OBSERVER });
        game.socket.emit(SOCKET, { type: "wwShow", kind: pageFlags(page).kind, id });
        return ui.notifications.info(`Showing ${page?.name} to everyone.`);
      case "journal": return page?.sheet?.render(true, { pageId: page.id });
      case "edit": this.editing = true; this._draftOverride = null; return this.refresh();
      case "cancel": this.editing = false; this._draftOverride = null; return this.refresh();
      case "delete":
        return Dialog.confirm({ title: "Delete from Who's Who", content: `<p>Delete <b>${esc(page?.name)}</b>? Its journal page and party notes go too.</p>`,
          yes: async () => { await page?.delete(); this.sel = null; this.editing = false; this.refresh(); } });
      case "maintag": {
        const form = a.closest("form"), inp = form.querySelector("[name=main]");
        let main = []; try { main = JSON.parse(inp.value || "[]"); } catch (e) { /* empty */ }
        const t = a.dataset.tag;
        main = main.includes(t) ? main.filter(x => x !== t) : [...main, t].slice(-2);
        inp.value = JSON.stringify(main);
        form.querySelectorAll("[data-act=maintag]").forEach(c => c.classList.toggle("on", main.includes(c.dataset.tag)));
        return;
      }
      case "icon": {
        const form = a.closest("form");
        form.querySelector("[name=icon]").value = a.dataset.icon;
        form.querySelectorAll("[data-act=icon]").forEach(c => c.classList.toggle("on", c === a));
        return;
      }
      case "browse": {
        const form = a.closest("form"), inp = form.querySelector(`[name=${a.dataset.field}]`);
        return new FilePicker({ type: "image", current: inp.value?.startsWith("svg:") ? "" : inp.value, callback: p => {
          inp.value = p;
          if (a.dataset.field === "icon") form.querySelectorAll("[data-act=icon]").forEach(c => c.classList.remove("on"));
        } }).browse();
      }
      case "mup": case "mdown": case "mdel": {
        const i = Number(a.dataset.i);
        return this._formMembers(root, list => {
          if (act === "mdel") list.splice(i, 1);
          else { const j = i + (act === "mup" ? -1 : 1); if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]]; }
        });
      }
      case "newnpc": { const p = await createNPC({}); this.open("npc", p.id); this.editing = true; return this.refresh(); }
      case "newgroup": { const p = await createGroup({}); this.open("group", p.id); this.editing = true; return this.refresh(); }
      case "starter": return importStarter();
      case "sections": this.panel = this.panel === "sections" ? null : "sections"; this._secDraft = this._treeDraft = this._colorDraft = null; return this.refresh();
      case "panelclose": this.panel = null; this._secDraft = this._treeDraft = this._colorDraft = null; return this.refresh();
      case "sadd": this._secDraft.push({ id: `s${Date.now()}`, name: "New section", q: "", depth: 0 }); return this.refresh();
      case "sdel": this._secDraft.splice(Number(a.dataset.i), 1); return this.refresh();
      case "sup": case "sdown": {
        const i = Number(a.dataset.i), j = i + (act === "sup" ? -1 : 1), s = this._secDraft;
        if (j >= 0 && j < s.length) [s[i], s[j]] = [s[j], s[i]];
        return this.refresh();
      }
      case "sdepth": { const s = this._secDraft[Number(a.dataset.i)]; s.depth = ((Number(s.depth) || 0) + 1) % 4; return this.refresh(); }
      case "nocolor": delete this._colorDraft[a.dataset.tag]; return this.refresh();
      case "tadd": {
        const v = root.querySelector(".newtag")?.value?.trim();
        if (v && !(v in this._treeDraft)) this._treeDraft[v] = ""; // "" = top level, kept so the tag is listed
        return this.refresh();
      }
      case "psave": {
        const once = root.querySelector(".once")?.checked ?? true;
        await game.settings.set(MOD, "wwSections", this._secDraft);
        await game.settings.set(MOD, "wwTree", this._treeDraft);
        await game.settings.set(MOD, "wwTagColors", this._colorDraft);
        await game.settings.set(MOD, "wwOnce", once);
        this.panel = null; this._secDraft = this._treeDraft = this._colorDraft = null;
        return this.refresh();
      }
    }
  }

  /** Group form re-draws use the unsaved draft, not the saved page. */
  model() {
    const m = this._baseModel();
    if (this._draftOverride && this.sel?.kind === "group") {
      const g = m.groups.find(x => x.id === this.sel.id);
      if (g) Object.assign(g, this._draftOverride);
    }
    return m;
  }

  // Drops: actors or actor folders make NPC pages (GM); a gallery face dropped on a group form adds a member.
  _canDragDrop() { return game.user.isGM; }
  async _onDrop(ev) {
    let data; try { data = JSON.parse(ev.dataTransfer.getData("text/plain")); } catch (e) { return; }
    if (data?.type === "f2fWhosWho") {
      if (this.editing && this.sel?.kind === "group") this._formMembers(this.element[0], list => { if (!list.some(m => m.id === data.id)) list.push({ id: data.id, role: "" }); });
      return;
    }
    if (!game.user.isGM) return;
    let actors = [];
    if (data?.type === "Actor") { const a = await fromUuid(data.uuid); if (a) actors = [a]; }
    else if (data?.type === "Folder") {
      const f = await fromUuid(data.uuid);
      if (f?.type === "Actor") actors = [...f.contents, ...(f.getSubfolders?.(true) ?? []).flatMap(s => s.contents)];
    }
    if (!actors.length) return;
    const made = await addActors(actors);
    ui.notifications.info(`Who's Who: added ${made.length} NPC${made.length === 1 ? "" : "s"} (hidden until you reveal them).`);
    if (made.length === 1) { this.open("npc", made[0].id); this.editing = true; }
    this.refresh();
  }
}

/* ------------------------------------------------------------------ wiring */

let app = null;
export function openWhosWho(kind, id) {
  app ??= new WhosWho();
  if (kind && id) app.open(kind, id);
  return app.rendered ? (app.bringToTop(), app.refresh()) : app.render(true);
}

Hooks.once("init", () => {
  game.settings.register(MOD, "wwSections", { scope: "world", config: false, type: Array, default: DEFAULT_SECTIONS, onChange: () => app?.refresh() });
  game.settings.register(MOD, "wwTree", { scope: "world", config: false, type: Object, default: DEFAULT_TREE, onChange: () => app?.refresh() });
  game.settings.register(MOD, "wwTagColors", { scope: "world", config: false, type: Object, default: DEFAULT_COLORS, onChange: () => app?.refresh() });
  game.settings.register(MOD, "wwOnce", { scope: "world", config: false, type: Boolean, default: true, onChange: () => app?.refresh() });
  game.settings.register(MOD, "wwClosed", { scope: "client", config: false, type: Object, default: {} });
  game.keybindings.register(MOD, "whosWho", {
    name: "Open Who's Who", hint: "The gallery of NPCs the party has met.",
    editable: [], onDown: () => { openWhosWho(); return true; }
  });
});

Hooks.on("getSceneControlButtons", controls => {
  const notes = controls.find(c => c.name === "notes");
  if (notes && !notes.tools.some(t => t.name === "f2f-whos-who")) notes.tools.push({ name: "f2f-whos-who", title: "Who's Who", icon: "fas fa-address-book", button: true, onClick: () => openWhosWho() });
});

// A button at the top of the Chat tab, where players spend most of their time.
Hooks.on("renderChatLog", (log, html) => {
  const el = html[0] ?? html;
  if (log.popOut || el.querySelector(".f2f-ww-chat")) return;
  const bar = document.createElement("div");
  bar.className = "f2f-ww-chat";
  bar.innerHTML = '<button type="button"><i class="fas fa-address-book"></i> Who\'s Who</button>';
  bar.querySelector("button").addEventListener("click", () => openWhosWho());
  el.prepend(bar);
});

Hooks.on("renderJournalDirectory", (dir, html) => {
  const el = html[0] ?? html;
  if (el.querySelector(".f2f-ww-open")) return;
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "f2f-ww-open"; btn.innerHTML = '<i class="fas fa-address-book"></i> Who\'s Who';
  btn.addEventListener("click", () => openWhosWho());
  (el.querySelector(".header-actions") ?? el.querySelector(".directory-header"))?.append(btn);
});

const ours = doc => !!doc?.parent?.getFlag?.(MOD, "whoswho");
for (const h of ["createJournalEntryPage", "updateJournalEntryPage", "deleteJournalEntryPage"]) Hooks.on(h, doc => { if (ours(doc)) app?.refresh(); });
Hooks.on("updateJournalEntry", doc => { if (doc.getFlag(MOD, "whoswho")) app?.refresh(); });
Hooks.on("updateActor", () => app?.refresh());

Hooks.once("ready", async () => {
  if (game.user.isGM && iAmResponsibleGM()) await ensureJournals();
  game.socket.on(SOCKET, msg => {
    if (msg?.type === "wwNote" && iAmResponsibleGM()) {
      const user = game.users.get(msg.uid);
      if (!user) return;
      if (msg.op === "add") addNote(msg.pageId, String(msg.payload ?? ""), user);
      else if (msg.op === "del") deleteNote(msg.pageId, Number(msg.payload), user);
    }
    if (msg?.type === "wwShow" && msg.id) {
      const page = wwJournal()?.pages.get(msg.id);
      if (page && canSee(page)) openWhosWho(msg.kind === "group" ? "group" : "npc", msg.id);
      else setTimeout(() => { const p = wwJournal()?.pages.get(msg.id); if (p && canSee(p)) openWhosWho(msg.kind === "group" ? "group" : "npc", msg.id); }, 800);
    }
  });
  const mod = game.modules.get(MOD);
  mod.api ??= {};
  mod.api.whosWho = { open: openWhosWho, get app() { return app; }, WhosWho, readAll, createNPC, createGroup, addActors, importStarter, importEntries, undoEntries, imagesInUse, matchActor, parseQuery, makeTree, ICONS };
});
