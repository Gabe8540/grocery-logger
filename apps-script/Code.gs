/**
 * Grocery Logger – Google Sheets backend
 *
 * Paste this whole file into Extensions → Apps Script in a Google Sheet,
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * The Sheet gets its tabs automatically: List, Trips, Categories, Imported.
 *
 * Claude adds items by dropping small .json files into the Drive folder
 * "Grocery Logger Inbox". This script reads them, adds them to the Sheet,
 * then moves each file to the trash.
 */

const DEFAULT_CATS = ['Produce','Meat & Seafood','Dairy & Eggs','Bakery','Pantry','Frozen','Snacks','Drinks','Household','Other'];
const LIST_HEAD  = ['id','name','qty','cat','price','done','addedAt'];
const TRIPS_HEAD = ['tripId','date','name','qty','cat','price','lineTotal'];

function sheet_(name, head) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(head);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, head.length).setFontWeight('bold');
    if (name === 'Categories') DEFAULT_CATS.forEach(c => sh.appendRow([c]));
  }
  return sh;
}
const listSh  = () => sheet_('List', LIST_HEAD);
const tripsSh = () => sheet_('Trips', TRIPS_HEAD);
const catsSh  = () => sheet_('Categories', ['name']);
const seenSh  = () => sheet_('Imported', ['entryId','addedAt']);

function rows_(sh) {
  const v = sh.getDataRange().getValues();
  const head = v.shift();
  return v.map((r, i) => { const o = { _row: i + 2 }; head.forEach((h, j) => o[h] = r[j]); return o; });
}

function readState_() {
  const items = rows_(listSh()).filter(r => r.id).map(r => ({
    id: String(r.id), name: String(r.name), qty: String(r.qty), cat: String(r.cat),
    price: r.price === '' ? '' : String(r.price), done: r.done === true || r.done === 'TRUE'
  }));
  const tripMap = {};
  rows_(tripsSh()).filter(r => r.tripId).forEach(r => {
    const id = String(r.tripId);
    const t = tripMap[id] || (tripMap[id] = { id, date: new Date(r.date).getTime(), items: [], total: 0 });
    t.items.push({ name: String(r.name), qty: String(r.qty), cat: String(r.cat), price: r.price === '' ? '' : String(r.price) });
    t.total += Number(r.lineTotal) || 0;
  });
  const cats = rows_(catsSh()).map(r => String(r.name)).filter(Boolean);
  return { items, trips: Object.values(tripMap), cats };
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function deleteRows_(sh, rowNums) {
  rowNums.sort((a, b) => b - a).forEach(n => sh.deleteRow(n));
}

// Stop typed text like "=SUM(...)" from being treated as a formula
const safe_ = v => /^[=+\-@]/.test(String(v)) ? "'" + v : v;
const lineTotal_ = i => (parseFloat(i.price) || 0) * (parseFloat(i.qty) || 1);


/* ---------- Inbox: entries Claude drops into the Drive folder ---------- */
const INBOX_FOLDER = 'Grocery Logger Inbox';

function applyEntries_(entries) {
  const L = listSh(), S = seenSh(), seen = new Set(rows_(S).map(r => String(r.entryId)));
  (entries || []).forEach(en => {
    if (!en || !en.id || seen.has(String(en.id)) || !Array.isArray(en.items)) return;
    if (en.type === 'trip') {
      const T = tripsSh(), when = new Date(en.date || Date.now());
      if (en.items.length) T.getRange(T.getLastRow() + 1, 1, en.items.length, TRIPS_HEAD.length).setValues(
        en.items.map(i => [en.id, when, safe_(i.name), safe_(i.qty || ''), safe_(i.cat || 'Other'), i.price || '', lineTotal_(i)])
      );
    } else {
      const open = new Set(rows_(L).filter(r => r.done !== true).map(r => String(r.name).toLowerCase()));
      en.items.forEach((i, ix) => {
        if (!open.has(String(i.name).toLowerCase())) L.appendRow([en.id + '-' + ix, safe_(i.name), safe_(i.qty || ''), safe_(i.cat || 'Other'), i.price || '', false, new Date()]);
      });
    }
    S.appendRow([String(en.id), new Date()]);
    seen.add(String(en.id));
  });
}

function inboxFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('inboxFolderId');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const it = DriveApp.getFoldersByName(INBOX_FOLDER);
  const f = it.hasNext() ? it.next() : DriveApp.createFolder(INBOX_FOLDER);
  props.setProperty('inboxFolderId', f.getId());
  return f;
}

// Checks the Drive folder at most once every 20 seconds
function importDrive_(force) {
  const cache = CacheService.getScriptCache();
  if (!force && cache.get('inboxChecked')) return;
  cache.put('inboxChecked', '1', 20);
  const files = inboxFolder_().getFiles();
  while (files.hasNext()) {
    const f = files.next();
    try {
      const data = JSON.parse(f.getBlob().getDataAsString());
      applyEntries_(Array.isArray(data.entries) ? data.entries : [data]);
      f.setTrashed(true);
    } catch (e) { /* leave files that aren't valid entries alone */ }
  }
}

// Run this once from the editor (select it, press Run) to grant access and test the inbox
function setup() {
  listSh(); tripsSh(); catsSh(); seenSh();
  importDrive_(true);
}

function doGet() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    try { importDrive_(false); } catch (e) {}
    SpreadsheetApp.flush();
    return json_({ ok: true, state: readState_() });
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const op = JSON.parse(e.postData.contents);
    const L = listSh();
    switch (op.action) {
      case 'add': {
        (op.items || []).forEach(i => {
          const exists = rows_(L).some(r => !(r.done === true) && String(r.name).toLowerCase() === String(i.name).toLowerCase());
          if (!exists) L.appendRow([i.id, safe_(i.name), safe_(i.qty || ''), safe_(i.cat || 'Other'), i.price || '', false, new Date()]);
        });
        break;
      }
      case 'toggle': {
        const r = rows_(L).find(r => String(r.id) === op.id);
        if (r) L.getRange(r._row, LIST_HEAD.indexOf('done') + 1).setValue(!!op.done);
        break;
      }
      case 'remove': {
        deleteRows_(L, rows_(L).filter(r => String(r.id) === op.id).map(r => r._row));
        break;
      }
      case 'clearDone': {
        deleteRows_(L, rows_(L).filter(r => r.done === true).map(r => r._row));
        break;
      }
      case 'logTrip': {
        const done = rows_(L).filter(r => r.done === true);
        if (done.length) {
          const T = tripsSh(), now = new Date();
          const tripId = now.getTime().toString(36);
          T.getRange(T.getLastRow() + 1, 1, done.length, TRIPS_HEAD.length).setValues(
            done.map(r => [tripId, now, r.name, r.qty, r.cat, r.price, lineTotal_(r)])
          );
          deleteRows_(L, done.map(r => r._row));
        }
        break;
      }
      case 'deleteTrip': {
        const T = tripsSh();
        deleteRows_(T, rows_(T).filter(r => String(r.tripId) === op.id).map(r => r._row));
        break;
      }
      case 'addCat': {
        const C = catsSh();
        if (!rows_(C).some(r => String(r.name) === op.name)) C.appendRow([safe_(op.name)]);
        break;
      }
      case 'removeCat': {
        const C = catsSh();
        deleteRows_(C, rows_(C).filter(r => String(r.name) === op.name).map(r => r._row));
        break;
      }
      case 'inbox': applyEntries_(op.entries);
        break;
      default:
        return json_({ ok: false, error: 'Unknown action' });
    }
    SpreadsheetApp.flush();
    return json_({ ok: true, state: readState_() });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
