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
const LIST_HEAD  = ['id','name','qty','cat','done','addedAt'];
// Each receipt is a header row (row = 'receipt') with its items grouped underneath (row = 'item')
const TRIPS_HEAD = ['receiptId','date','item','qty','category','row'];
const CATS_HEAD  = ['name','items bought','times bought'];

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
const catsSh  = () => sheet_('Categories', CATS_HEAD);
const seenSh  = () => sheet_('Imported', ['entryId','addedAt']);

function rows_(sh) {
  const v = sh.getDataRange().getValues();
  const head = v.shift();
  return v.map((r, i) => { const o = { _row: i + 2 }; head.forEach((h, j) => o[h] = r[j]); return o; });
}

function readState_() {
  const items = rows_(listSh()).filter(r => r.id).map(r => ({
    id: String(r.id), name: String(r.name), qty: String(r.qty), cat: String(r.cat),
    done: r.done === true || r.done === 'TRUE'
  }));
  const tripMap = {};
  rows_(tripsSh()).filter(r => r.receiptId && r.row === 'item').forEach(r => {
    const id = String(r.receiptId);
    const t = tripMap[id] || (tripMap[id] = { id, date: new Date(r.date).getTime(), items: [] });
    t.items.push({ name: String(r.item), qty: String(r.qty), cat: String(r.category) });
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

/* ---------- Receipts ---------- */
// Writes one receipt: a header row, then its items grouped (collapsed) underneath
function writeReceipt_(id, date, items) {
  if (!items.length) return;
  const T = tripsSh();
  T.setRowGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE);
  const start = T.getLastRow() + 1, when = new Date(date || Date.now());
  const label = '🧾 Receipt – ' + items.length + ' item' + (items.length > 1 ? 's' : '');
  const rows = [[id, when, label, '', '', 'receipt']].concat(
    items.map(i => [id, when, safe_(i.name), safe_(i.qty || '1'), safe_(i.cat || 'Other'), 'item']));
  T.getRange(start, 1, rows.length, TRIPS_HEAD.length).setValues(rows);
  T.getRange(start, 1, 1, TRIPS_HEAD.length).setFontWeight('bold').setBackground('#e3f0e8');
  T.getRange(start + 1, 1, items.length, TRIPS_HEAD.length).setFontWeight('normal').setBackground(null);
  T.getRange(start + 1, 1, items.length, 1).shiftRowGroupDepth(1);
  T.getRowGroup(start + 1, 1).collapse();
}

// Rebuilds the Categories tab: every category with the items bought in it
function refreshCats_() {
  const C = catsSh();
  const head = C.getRange(1, 1, 1, CATS_HEAD.length).getValues()[0];
  if (head.join() !== CATS_HEAD.join()) C.getRange(1, 1, 1, CATS_HEAD.length).setValues([CATS_HEAD]).setFontWeight('bold');
  const byCat = {};
  rows_(tripsSh()).filter(r => r.row === 'item').forEach(r => {
    const c = String(r.category || 'Other'), n = String(r.item);
    const e = byCat[c] || (byCat[c] = { names: {}, count: 0 });
    e.names[n] = true; e.count += parseFloat(r.qty) || 1;
  });
  const names = rows_(C).map(r => String(r.name)).filter(Boolean);
  Object.keys(byCat).forEach(c => { if (!names.includes(c)) names.push(c); });
  if (C.getLastRow() > 1) C.getRange(2, 1, C.getLastRow() - 1, CATS_HEAD.length).clearContent();
  if (names.length) C.getRange(2, 1, names.length, CATS_HEAD.length).setValues(names.map(n => {
    const e = byCat[n];
    return [n, e ? Object.keys(e.names).join(', ') : '', e ? e.count : 0];
  }));
}

// One-time upgrade of older layouts (with price columns) to the receipt layout
function migrate_() {
  const L = listSh(), lh = L.getRange(1, 1, 1, L.getLastColumn()).getValues()[0];
  const pi = lh.indexOf('price');
  if (pi >= 0) L.deleteColumn(pi + 1);
  const T = tripsSh(), th = T.getRange(1, 1, 1, T.getLastColumn()).getValues()[0];
  if (th.join() !== TRIPS_HEAD.join()) {
    const old = rows_(T), trips = {};
    old.forEach(r => {
      const id = String(r.tripId || r.receiptId || ''); if (!id || r.row === 'receipt') return;
      const t = trips[id] || (trips[id] = { date: r.date, items: [] });
      t.items.push({ name: r.name || r.item, qty: r.qty, cat: r.cat || r.category });
    });
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ss.deleteSheet(T);
    tripsSh();
    Object.keys(trips).forEach(id => writeReceipt_(id, trips[id].date, trips[id].items));
  }
}


/* ---------- Inbox: entries Claude drops into the Drive folder ---------- */
const INBOX_FOLDER = 'Grocery Logger Inbox';

function applyEntries_(entries) {
  const L = listSh(), S = seenSh(), seen = new Set(rows_(S).map(r => String(r.entryId)));
  (entries || []).forEach(en => {
    if (!en || !en.id || seen.has(String(en.id)) || !Array.isArray(en.items)) return;
    if (en.type === 'trip') {
      writeReceipt_(en.id, en.date, en.items);
    } else {
      const open = new Set(rows_(L).filter(r => r.done !== true).map(r => String(r.name).toLowerCase()));
      en.items.forEach((i, ix) => {
        if (!open.has(String(i.name).toLowerCase())) L.appendRow([en.id + '-' + ix, safe_(i.name), safe_(i.qty || ''), safe_(i.cat || 'Other'), false, new Date()]);
      });
    }
    S.appendRow([String(en.id), new Date()]);
    seen.add(String(en.id));
  });
  refreshCats_();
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
  migrate_();
  importDrive_(true);
  refreshCats_();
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
          if (!exists) L.appendRow([i.id, safe_(i.name), safe_(i.qty || ''), safe_(i.cat || 'Other'), false, new Date()]);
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
          const now = new Date();
          writeReceipt_(now.getTime().toString(36), now, done.map(r => ({ name: r.name, qty: r.qty, cat: r.cat })));
          deleteRows_(L, done.map(r => r._row));
          refreshCats_();
        }
        break;
      }
      case 'deleteTrip': {
        const T = tripsSh();
        deleteRows_(T, rows_(T).filter(r => String(r.receiptId) === op.id).map(r => r._row));
        refreshCats_();
        break;
      }
      case 'addCat': {
        const C = catsSh();
        if (!rows_(C).some(r => String(r.name) === op.name)) C.appendRow([safe_(op.name), '', 0]);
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
