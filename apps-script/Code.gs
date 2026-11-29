/** @OnlyCurrentDoc */
/**
 * Grocery Logger – Google Sheets backend
 *
 * Paste this whole file into Extensions → Apps Script in a Google Sheet,
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * The Sheet gets three tabs automatically: List, Trips, Categories.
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

function doGet() {
  return json_({ ok: true, state: readState_() });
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
