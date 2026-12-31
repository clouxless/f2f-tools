/**
 * Fire to Fire: Import Encounter Zip (Foundry v11 + dnd4e). Formerly a macro (v6); now part of Table Tools.
 * GM only: the "Import Encounter Zip" button at the top of the Actors tab, or
 * game.modules.get("f2f-tools").api.encounters.open().
 *
 * Imports a zip Claude builds (tools/build_encounter.py in the encounter kit): uploads the art and tokens,
 * creates the actors, any handouts as journal entries, a battle map scene with the monsters placed, and
 * Who's Who NPCs and groups. A `portraits` section swaps in new portrait art on actors that already exist
 * (only where the portrait is still the old token image; tokens are kept). "Undo an import..." reverses one (the same import log the macro kept, so
 * imports made with the macro can be undone here too). Macros can't delete files, so undo overwrites each
 * image it uploaded with a 1-pixel blank and lists the paths in a GM-only "Trash" journal entry.
 */

let STAGE = "starting";   // v5: which step is running, shown if the import fails
const step = (name) => { STAGE = name; ui.notifications.info(`Importing: ${name}...`); };
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };
const ext = n => n.split(".").pop().toLowerCase();
const ART_ROOT = "1A2-fire2fire/Encounters";
const LOG_FLAG = "f2fEncounterImports";   // import records, kept on the GM's user (newest last, max 20)
const norm = p => { try { return decodeURIComponent(p ?? ""); } catch (e) { return p ?? ""; } };
const wwPages = () => game.journal?.find(j => j.getFlag("f2f-tools", "whoswho") === "main")?.pages.contents ?? [];

/**
 * Portraits for actors that already exist: enc.portraits = [{ label, art, oldImages: [paths], actorIds? }].
 * For each entry, the actors whose portrait is still one of oldImages (paths compared URL-decoded), and the
 * Who's Who NPCs whose own portrait is one of them. Actors in actorIds whose portrait was changed since are listed as skipped.
 */
function portraitPlan(enc, files) {
  return (enc.portraits ?? []).map((p, i) => {
    const old = new Set((p.oldImages ?? []).map(norm));
    const actors = game.actors.filter(a => old.has(norm(a.img)));
    const changed = (p.actorIds ?? []).map(id => game.actors.get(id)).filter(a => a && !old.has(norm(a.img)));
    const pages = wwPages().filter(pg => old.has(norm(pg.flags?.["f2f-tools"]?.ww?.img)));
    return { i, p, actors, changed, pages, missing: !files[p.art] };
  });
}

const getLog = () => foundry.utils.deepClone(game.user.getFlag("world", LOG_FLAG) ?? []);
const setLog = log => game.user.setFlag("world", LOG_FLAG, log.slice(-20));

async function ensureDir(path) {
  let cur = "";
  for (const part of path.split("/").filter(Boolean)) {
    cur = cur ? `${cur}/${part}` : part;
    try { await FilePicker.browse("data", cur); }
    catch (e) { await FilePicker.createDirectory("data", cur); }
  }
}

async function readZip(file) {
  // JSZip ships with the module (scripts/vendor/jszip.min.js, loaded before this file).
  const JSZip = globalThis.JSZip ?? (await import("https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm")).default;
  const zip = await JSZip.loadAsync(file);
  const files = {};
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || entry.name.startsWith("__MACOSX")) continue;
    const name = entry.name.split("/").pop();
    const blob = await entry.async("blob");
    files[name] = new File([blob], name, { type: MIME[ext(name)] ?? "application/octet-stream" });
  }
  if (!files["encounter.json"]) throw new Error("No encounter.json in the zip.");
  return { files, enc: JSON.parse(await files["encounter.json"].text()) };
}

// "Parent/Child" paths for every folder of a type, for the dropdowns
function folderOptions(type) {
  const path = f => f.folder ? `${path(f.folder)} / ${f.name}` : f.name;
  return game.folders.filter(f => f.type === type)
    .map(f => ({ id: f.id, label: path(f) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

async function importEncounter({ files, enc }, { folderName, parentId, artFolder, replace, makeScene, sceneName, sceneFolderId, viewScene, addWhosWho, portraitPicks }) {
  artFolder = artFolder.replace(/^\/+|\/+$/g, "");

  // 1. upload art
  step("creating the art folder");
  await ensureDir(artFolder);
  const uploaded = {};
  const plan = portraitPlan(enc, files);
  const skipArt = new Set(plan.filter(r => !portraitPicks?.has(r.i) || !(r.actors.length || r.pages.length)).map(r => r.p.art));
  for (const [name, file] of Object.entries(files)) {
    if (!MIME[ext(name)] || skipArt.has(name)) continue;
    STAGE = `uploading ${name} (${Math.round(file.size / 1024)} KB)`;
    const res = await FilePicker.upload("data", artFolder, file, {}, { notify: false });
    if (res === false || res?.status === "error") throw new Error(`The server refused ${name}${res?.message ? ": " + res.message : ""}`);
    uploaded[name] = `${artFolder}/${name}`;
  }
  const fix = p => (p && p.startsWith("art/") && uploaded[p.slice(4)]) ? uploaded[p.slice(4)] : p;

  const rec = { id: foundry.utils.randomID(), name: folderName, time: Date.now(), artFolder, files: Object.values(uploaded),
                actors: [], replaced: [], actorFolder: null, journals: [], journalFolder: null, scene: null, whosWho: null, portraits: [] };

  // 1b. new portraits on existing actors (and Who's Who NPCs showing the old image); tokens stay as they are
  let portraitMsg = "";
  if (plan.length) {
    step("updating portraits");
    let pa = 0, pw = 0;
    for (const row of plan) {
      const path = uploaded[row.p.art];
      if (!path || !portraitPicks?.has(row.i)) continue;
      for (const a of row.actors) {
        STAGE = `updating the portrait of ${a.name}`;
        const oldImg = a.img;
        // pass the current token image too, so Foundry doesn't move the token along with the portrait
        await a.update({ img: path, "prototypeToken.texture.src": a.prototypeToken.texture.src });
        rec.portraits.push({ actorId: a.id, oldImg, newImg: path }); pa++;
      }
      for (const pg of row.pages) {
        const oldImg = pg.flags["f2f-tools"].ww.img;
        await pg.update({ "flags.f2f-tools.ww.img": path });
        rec.portraits.push({ journalId: pg.parent.id, pageId: pg.id, oldImg, newImg: path }); pw++;
      }
    }
    portraitMsg = ` ${pa} portrait${pa === 1 ? "" : "s"} updated (tokens unchanged)${pw ? `, ${pw} Who's Who picture${pw === 1 ? "" : "s"}` : ""}.`;
  }

  // 2. the encounter's Actors folder, inside the chosen parent (or top level); none if the zip has no actors
  let folder = game.folders.find(f => f.type === "Actor" && f.name === folderName && (f.folder?.id ?? "") === parentId);
  if (!folder && enc.actors?.length) { folder = await Folder.create({ name: folderName, type: "Actor", folder: parentId || null }); rec.actorFolder = folder.id; }

  // 3. actors
  let made = 0, skipped = 0, replaced = 0;
  const byName = {};
  step("creating actors");
  for (const data of structuredClone(enc.actors ?? [])) {
    STAGE = `creating actor ${data.name}`;
    data.img = fix(data.img);
    if (data.prototypeToken?.texture) data.prototypeToken.texture.src = fix(data.prototypeToken.texture.src);
    data.folder = folder.id;
    const existing = folder.contents.find(a => a.name === data.name);
    if (existing) {
      if (!replace) { skipped++; byName[data.name] = existing; continue; }
      rec.replaced.push(existing.toObject());
      await existing.delete(); replaced++;
    }
    byName[data.name] = await Actor.create(data);
    rec.actors.push(byName[data.name].id);
    made++;
  }

  // 3b. Who's Who: NPC pages (linked to the actors above), groups, tag parents and colours
  let wwMsg = "";
  if (enc.whosWho && addWhosWho) {
    const api = game.modules.get("f2f-tools")?.api?.whosWho;
    if (!api?.importEntries) wwMsg = " Who's Who skipped: the Who's Who isn't loaded.";
    else {
      step("adding to the Who's Who");
      const data = structuredClone(enc.whosWho);
      for (const n of data.npcs ?? []) n.img = fix(n.img);
      for (const g of data.groups ?? []) g.icon = fix(g.icon);
      const actorIds = Object.fromEntries(Object.entries(byName).map(([k, a]) => [k, a.id]));
      rec.whosWho = await api.importEntries(data, { replace, actorIds });
      const w = rec.whosWho;
      wwMsg = ` Who's Who: ${w.made} added${w.updated ? `, ${w.updated} updated` : ""}${w.skipped ? `, ${w.skipped} already there` : ""}.`;
    }
  }

  // 4. handouts: journal entries in a Journal folder of the same name, viewable by players
  let journalMsg = "";
  if (enc.journals?.length) {
    let jf = game.folders.find(f => f.type === "JournalEntry" && f.name === folderName && !f.folder);
    if (!jf) { jf = await Folder.create({ name: folderName, type: "JournalEntry" }); rec.journalFolder = jf.id; }
    let jMade = 0;
    for (const j of enc.journals) {
      const existing = jf.contents.find(e => e.name === j.name);
      if (existing) { if (!replace) continue; rec.replaced.push({ journal: existing.toObject() }); await existing.delete(); }
      const je = await JournalEntry.create({
        name: j.name, folder: jf.id, ownership: { default: j.playerView === false ? 0 : CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
        pages: (j.pages ?? [{ name: j.name, html: j.html }]).map(p => ({ name: p.name, type: "text", text: { content: p.html, format: 1 } }))
      });
      rec.journals.push(je.id);
      jMade++;
    }
    journalMsg = ` ${jMade} handout${jMade === 1 ? "" : "s"} in the Journal folder "${folderName}".`;
  }

  // 5. battle map scene, with the monsters placed on it
  let sceneMsg = "", createdScene = null;
  if (enc.scene && makeScene) {
    step("creating the scene");
    const sc = enc.scene, G = sc.gridSize;
    const scene = await Scene.create({
      name: sceneName || sc.name, folder: sceneFolderId || null, navigation: false, padding: 0,
      width: sc.cols * G, height: sc.rows * G, backgroundColor: "#999999",
      background: { src: fix(sc.img) },
      grid: { type: 1, size: G, color: "#000000", alpha: sc.gridAlpha ?? 0.15, distance: 1, units: "sq" },
      tokenVision: false, fogExploration: false, globalLight: false
    });
    const tokens = [];
    for (const t of sc.tokens ?? []) {
      const actor = byName[t.actor];
      if (!actor) continue;
      const td = await actor.getTokenDocument({ x: t.col * G, y: t.row * G, hidden: !!t.hidden });
      tokens.push(td.toObject());
    }
    if (tokens.length) await scene.createEmbeddedDocuments("Token", tokens);
    try { const th = await scene.createThumbnail(); await scene.update({ thumb: th.thumb }); } catch (e) { console.warn("Thumbnail not created", e); }
    createdScene = scene;
    rec.scene = scene.id;
    sceneMsg = ` Scene "${scene.name}" created with ${tokens.length} tokens.`;
  }
  await setLog([...getLog(), rec]);
  if (createdScene && viewScene) await createdScene.view();   // only you go there; players stay where they are
  ui.notifications.info(`${folderName}: ${made} actors created (${replaced} replaced, ${skipped} skipped), ${Object.keys(uploaded).length} images uploaded to ${artFolder}.${portraitMsg}${journalMsg}${sceneMsg}${wwMsg}`, { permanent: !!wwMsg });
}

// a 1x1 transparent image of the same type, to overwrite an uploaded file in place
const blankFile = name => new Promise(res => {
  const c = document.createElement("canvas"); c.width = c.height = 1;
  const type = MIME[ext(name)] ?? "image/png";
  c.toBlob(b => res(new File([b], name, { type })), type);
});

async function trashFiles(rec) {
  // skip images another logged import or anything in the world still uses
  const others = new Set(getLog().filter(r => r.id !== rec.id).flatMap(r => r.files ?? []));
  const inUse = new Set();
  for (const a of game.actors) { inUse.add(a.img); inUse.add(a.prototypeToken?.texture?.src); }
  for (const sc of game.scenes) { inUse.add(sc.background?.src); for (const t of sc.tokens) inUse.add(t.texture?.src); }
  for (const p of game.modules.get("f2f-tools")?.api?.whosWho?.imagesInUse?.() ?? []) inUse.add(p);
  const blanked = [], kept = [];
  for (const path of rec.files ?? []) {
    if (others.has(path) || inUse.has(path)) { kept.push(path); continue; }
    const cut = path.lastIndexOf("/");
    try { await FilePicker.upload("data", path.slice(0, cut), await blankFile(path.slice(cut + 1)), {}, { notify: false }); blanked.push(path); }
    catch (e) { console.warn("Could not blank", path, e); kept.push(path); }
  }
  if (blanked.length) {
    const trash = game.journal.find(j => j.name === "Trash" && !j.folder)
      ?? await JournalEntry.create({ name: "Trash", ownership: { default: 0 } });
    const li = blanked.map(p => `<li><code>${esc(p)}</code></li>`).join("");
    await trash.createEmbeddedDocuments("JournalEntryPage", [{
      name: `${rec.name} (${new Date().toLocaleString()})`, type: "text",
      text: { format: 1, content: `<p>Blanked by undoing the import "${esc(rec.name)}". Safe to delete from the Data folder:</p><ul>${li}</ul>` }
    }]);
  }
  return { blanked: blanked.length, kept: kept.length };
}

async function undoImport(recId) {
  const log = getLog();
  const rec = log.find(r => r.id === recId);
  if (!rec) return ui.notifications.warn("That import is no longer in the log.");
  let n = 0;
  const del = async doc => { if (doc) { await doc.delete(); n++; } };
  if (rec.whosWho) {   // Who's Who first, while the actors it links to still exist
    const api = game.modules.get("f2f-tools")?.api?.whosWho;
    if (api?.undoEntries) n += await api.undoEntries(rec.whosWho);
    else ui.notifications.warn("Table Tools isn't active, so the Who's Who entries from this import were left in place.");
  }
  let portraitsBack = 0;
  for (const c of [...(rec.portraits ?? [])].reverse()) {   // portraits: only where the imported art is still in place
    if (c.actorId) {
      const a = game.actors.get(c.actorId);
      if (a && norm(a.img) === norm(c.newImg)) { await a.update({ img: c.oldImg, "prototypeToken.texture.src": a.prototypeToken.texture.src }); portraitsBack++; }
    } else {
      const pg = game.journal.get(c.journalId)?.pages.get(c.pageId);
      if (pg && norm(pg.flags?.["f2f-tools"]?.ww?.img) === norm(c.newImg)) { await pg.update({ "flags.f2f-tools.ww.img": c.oldImg }); portraitsBack++; }
    }
  }
  for (const id of rec.actors) await del(game.actors.get(id));
  for (const id of rec.journals) await del(game.journal.get(id));
  if (rec.scene) await del(game.scenes.get(rec.scene));
  let restored = 0;
  for (const old of rec.replaced) {   // put back anything this import replaced
    if (old.journal) await JournalEntry.create(old.journal, { keepId: true });
    else await Actor.create(old, { keepId: true });
    restored++;
  }
  for (const id of [rec.actorFolder, rec.journalFolder]) {   // folders it created, if now empty
    const f = id && game.folders.get(id);
    if (f && !f.contents.length && !f.children?.length) await f.delete();
  }
  const t = await trashFiles(rec);
  await setLog(log.filter(r => r.id !== recId));
  ui.notifications.info(`Undid "${rec.name}": ${n} documents removed${restored ? `, ${restored} restored` : ""}${portraitsBack ? `, ${portraitsBack} portraits put back` : ""}. `
    + `${t.blanked} images blanked and listed in the "Trash" journal${t.kept ? `; ${t.kept} kept because something else still uses them` : ""}.`);
}

function undoDialog() {
  const log = getLog().reverse();
  if (!log.length) return ui.notifications.info("No encounter imports to undo.");
  const row = r => `<option value="${r.id}">${esc(r.name)} (${new Date(r.time).toLocaleString()}): ${r.actors.length} actors${r.scene ? ", scene" : ""}${r.journals.length ? `, ${r.journals.length} handouts` : ""}${r.whosWho ? `, ${r.whosWho.made} Who's Who entries` : ""}${r.portraits?.length ? `, ${r.portraits.length} portraits` : ""}</option>`;
  new Dialog({
    title: "Undo an Encounter Import",
    content: `<form><div class="form-group"><label>Import</label><select name="rec">${log.map(row).join("")}</select></div>
      <p class="notes">Deletes the actors, scene, handouts and Who's Who entries that import created, puts back anything it replaced and any portraits it changed, and removes folders it made if they're empty. Its images are overwritten with blanks and listed in the "Trash" journal entry for you to delete by hand.</p></form>`,
    buttons: {
      undo: { label: "Undo", callback: async html => {
        try { await undoImport(html.find('[name="rec"]').val()); }
        catch (e) { console.error(e); ui.notifications.error(`Undo failed: ${e.message}`); }
      } },
      cancel: { label: "Cancel" }
    },
    default: "cancel"
  }).render(true);
}

const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const opts = type => folderOptions(type).map(o => `<option value="${o.id}">${esc(o.label)}</option>`).join("");

/** The Import Encounter Zip window (GM only). */
export function openEncounterImport() {
if (!game.user.isGM) return ui.notifications.warn("Only the GM can import encounters.");
let loaded = null;   // { files, enc } once a zip is picked
let plan = [];
new Dialog({
  title: "Import Encounter Zip",
  content: `<form>
    <div class="form-group"><label>Encounter zip</label><input type="file" name="zip" accept=".zip"></div>
    <p class="notes" name="status">Pick a zip to start.</p>
    <div class="form-group"><label>Folder name</label><input type="text" name="folderName" placeholder="Encounter name"></div>
    <div class="form-group"><label>Put it inside</label>
      <select name="parentId"><option value="">(top level of the Actors tab)</option>${opts("Actor")}</select></div>
    <div class="form-group"><label>Save art to</label>
      <div class="form-fields"><input type="text" name="artFolder" placeholder="${ART_ROOT}/...">
      <button type="button" name="browse" title="Pick a folder" style="flex:0 0 32px"><i class="fas fa-folder-open"></i></button></div></div>
    <div class="form-group"><label>Replace actors with the same name in the folder</label><input type="checkbox" name="replace"></div>
    <fieldset name="sceneBox" style="display:none"><legend>Battle map</legend>
      <div class="form-group"><label>Create the scene</label><input type="checkbox" name="makeScene" checked></div>
      <div class="form-group"><label>Scene name</label><input type="text" name="sceneName"></div>
      <div class="form-group"><label>Put it inside</label>
        <select name="sceneFolderId"><option value="">(top level of the Scenes tab)</option>${opts("Scene")}</select></div>
      <div class="form-group"><label>Take me to the scene after import (players stay put)</label><input type="checkbox" name="viewScene" checked></div>
    </fieldset>
    <fieldset name="portraitBox" style="display:none"><legend>New portraits for existing actors</legend>
      <p class="notes">Each picture becomes the portrait of the actors whose portrait is still the old token. Tokens aren't changed. Untick any you don't want.</p>
      <div name="portraitList" style="max-height:300px;overflow:auto"></div>
    </fieldset>
    <fieldset name="wwBox" style="display:none"><legend>Who's Who</legend>
      <div class="form-group"><label name="wwLabel">Add to the Who's Who</label><input type="checkbox" name="addWhosWho" checked></div>
      <p class="notes">New NPCs start hidden: reveal them from the Who's Who when the party meets them. With "Replace" ticked, NPCs and groups with the same name are updated (party notes are kept).</p>
    </fieldset>
  </form>`,
  render: html => {
    const $ = s => html.find(`[name="${s}"]`);
    let artEdited = false;
    $("artFolder").on("input", () => artEdited = true);
    $("folderName").on("input", ev => { if (!artEdited) $("artFolder").val(`${ART_ROOT}/${ev.target.value}`); });
    $("browse").on("click", () => new FilePicker({
      type: "folder", activeSource: "data", current: $("artFolder").val() || ART_ROOT,
      callback: path => { $("artFolder").val(path); artEdited = true; }
    }).browse());
    $("zip").on("change", async ev => {
      const file = ev.target.files[0];
      if (!file) return;
      $("status").text("Reading zip...");
      try {
        loaded = await readZip(file);
        const n = loaded.enc.actors?.length ?? 0;
        const ww = loaded.enc.whosWho;
        const wn = ww?.npcs?.length ?? 0, wg = ww?.groups?.length ?? 0;
        const jn = loaded.enc.journals?.length ?? 0;
        $("status").text(`${loaded.enc.name}: ` + (n || !loaded.enc.portraits?.length ? `${n} actor${n === 1 ? "" : "s"}: ${(loaded.enc.actors ?? []).map(a => a.name).join(", ")}` : "") + (jn ? ` | ${jn} handout${jn === 1 ? "" : "s"}` : "") + (ww ? ` | Who's Who: ${wn} NPC${wn === 1 ? "" : "s"}${wg ? `, ${wg} group${wg === 1 ? "" : "s"}` : ""}` : ""));
        $("wwBox").toggle(!!ww);
        if (ww) $("wwLabel").text(`Add ${wn} NPC${wn === 1 ? "" : "s"}${wg ? ` and ${wg} group${wg === 1 ? "" : "s"}` : ""} to the Who's Who`);
        if (!$("folderName").val()) $("folderName").val(loaded.enc.actorFolder || loaded.enc.name);
        if (!artEdited) $("artFolder").val(loaded.enc.artFolder || `${ART_ROOT}/${$("folderName").val()}`);
        plan = portraitPlan(loaded.enc, loaded.files);
        $("portraitBox").toggle(plan.length > 0);
        if (plan.length) {
          const ready = plan.filter(r => (r.actors.length || r.pages.length) && !r.missing).length;
          $("status").text($("status").text().replace(/: $/, ": ") + `${n ? " | " : ""}${ready} of ${plan.length} new portraits match actors`);
          $("portraitList").html(plan.map(r => {
            const f = loaded.files[r.p.art];
            const thumb = f ? URL.createObjectURL(f) : "";
            const ok = (r.actors.length || r.pages.length) && !r.missing;
            const who = r.missing ? "<i>picture missing from the zip</i>"
              : r.actors.length ? r.actors.map(a => esc(a.name)).join(", ") + (r.pages.length ? " (and their Who's Who picture)" : "")
              : r.pages.length ? "Who's Who picture only"
              : r.changed.length ? `<i>${r.changed.map(a => esc(a.name)).join(", ")}: portrait already changed, skipped</i>` : "<i>no matching actor</i>";
            return `<label style="display:flex;align-items:center;gap:6px;margin:2px 0">
              <input type="checkbox" name="pick" value="${r.i}" ${ok ? "checked" : "disabled"} style="flex:0 0 auto">
              ${thumb ? `<img src="${thumb}" style="width:36px;height:36px;object-fit:cover;border:none;flex:0 0 36px">` : ""}
              <span><b>${esc(r.p.label ?? r.p.art)}</b><br><span style="font-size:11px">${who}</span></span></label>`;
          }).join(""));
        }
        const sc = loaded.enc.scene;
        $("sceneBox").toggle(!!sc);
        if (sc) {
          $("sceneName").val(sc.name);
          $("status").text($("status").text() + ` | Map: ${sc.cols} x ${sc.rows} squares, ${sc.tokens?.length ?? 0} tokens`);
        }
      } catch (e) {
        loaded = null;
        console.error(e);
        $("status").text(`Could not read that zip: ${e.message}`);
      }
    });
  },
  buttons: {
    import: {
      label: "Import",
      callback: async html => {
        const v = s => html.find(`[name="${s}"]`);
        if (!loaded) return ui.notifications.warn("Pick the encounter .zip first.");
        const folderName = v("folderName").val().trim();
        const artFolder = v("artFolder").val().trim();
        if (!folderName || !artFolder) return ui.notifications.warn("Fill in the folder name and where to save the art.");
        try {
          ui.notifications.info("Importing encounter...");
          await importEncounter(loaded, {
            folderName, artFolder, parentId: v("parentId").val(), replace: v("replace")[0].checked,
            makeScene: v("makeScene")[0].checked, sceneName: v("sceneName").val().trim(), sceneFolderId: v("sceneFolderId").val(),
            viewScene: v("viewScene")[0].checked, addWhosWho: v("addWhosWho")[0].checked,
            portraitPicks: new Set(html.find('[name="pick"]:checked').map((i, el) => Number(el.value)).get())
          });
        } catch (e) {
          console.error(e);
          ui.notifications.error(`Encounter import failed while ${STAGE}: ${e.message}`, { permanent: true });
          new Dialog({ title: "Encounter import failed", content: `<p><b>Step:</b> ${esc(STAGE)}</p><p><b>Error:</b> ${esc(e.message)}</p><pre style="white-space:pre-wrap;font-size:11px;max-height:300px;overflow:auto">${esc(e.stack ?? "")}</pre><p>Screenshot this and send it to Claude.</p>`, buttons: { ok: { label: "OK" } } }).render(true);
        }
      }
    },
    undo: { label: "Undo an import...", callback: () => undoDialog() },
    cancel: { label: "Cancel" }
  },
  default: "import"
}, { width: 520 }).render(true);
}

Hooks.on("renderActorDirectory", (dir, html) => {
  if (!game.user.isGM) return;
  const el = html[0] ?? html;
  if (el.querySelector(".f2f-enc-import")) return;
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "f2f-enc-import";
  btn.innerHTML = '<i class="fas fa-file-archive"></i> Import Encounter Zip';
  btn.addEventListener("click", () => openEncounterImport());
  (el.querySelector(".header-actions") ?? el.querySelector(".directory-header"))?.append(btn);
});

Hooks.once("ready", () => {
  const mod = game.modules.get("f2f-tools");
  mod.api ??= {};
  mod.api.encounters = { open: openEncounterImport, undo: undoDialog };
});
