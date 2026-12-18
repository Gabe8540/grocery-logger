// Runs apps-script/Code.gs in Node against small in-memory stand-ins for the Apps Script services.
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
// A cell value that Sheets would run as a formula (an apostrophe in front makes it plain text)
const FORMULA = /^[\t\r\n ]*[=+\-@]/;

function makeEnv(opts = {}) {
  const sheets = [];
  const formulaWrites = [];
  let failOnSetValues = null;
  const cell = v => {
    if (typeof v === 'string' && FORMULA.test(v)) formulaWrites.push(v);
    // Sheets keeps the text after a leading apostrophe and drops the apostrophe on read
    return typeof v === 'string' && v[0] === "'" ? v.slice(1) : v;
  };
  function Sheet(name) {
    this.name = name; this.data = [];
  }
  Sheet.prototype = {
    getName() { return this.name; },
    setName(n) { this.name = n; return this; },
    getLastRow() { return this.data.length; },
    getLastColumn() { return this.data.reduce((m, r) => Math.max(m, r.length), 0); },
    appendRow(r) { this.data.push(r.map(cell)); return this; },
    deleteRow(n) { this.data.splice(n - 1, 1); },
    clear() { this.data = []; return this; },
    getDataRange() {
      const w = this.getLastColumn() || 1;
      const vals = this.data.length ? this.data.map(r => Array.from({ length: w }, (_, j) => r[j] === undefined ? '' : r[j])) : [['']];
      return { getValues: () => vals.map(r => r.slice()) };
    },
    getRange(row, col, nr = 1, nc = 1) {
      const sh = this;
      const rng = {
        getValues() {
          const out = [];
          for (let i = 0; i < nr; i++) { const r = sh.data[row - 1 + i] || []; out.push(Array.from({ length: nc }, (_, j) => r[col - 1 + j] === undefined ? '' : r[col - 1 + j])); }
          return out;
        },
        setValues(vals) {
          if (failOnSetValues && failOnSetValues(sh)) throw new Error('simulated failure');
          vals.forEach((r, i) => { const t = sh.data[row - 1 + i] || (sh.data[row - 1 + i] = []); r.forEach((v, j) => { t[col - 1 + j] = cell(v); }); });
          return rng;
        },
        setValue(v) { return rng.setValues([[v]]); },
        shiftRowGroupDepth() { return rng; }
      };
      ['setFontWeight', 'setBackground', 'setFontColor', 'setHorizontalAlignment'].forEach(f => { rng[f] = () => rng; });
      return rng;
    },
    setFrozenRows() {}, setColumnWidth() {}, hideSheet() {}, setRowGroupControlPosition() {},
    getRowGroup() { return { collapse() {} }; }
  };
  const ss = {
    getSheetByName: n => sheets.find(s => s.name === n) || null,
    insertSheet: n => { const s = new Sheet(n); sheets.push(s); return s; },
    deleteSheet: s => { sheets.splice(sheets.indexOf(s), 1); },
    setActiveSheet() {}, moveActiveSheet() {}
  };
  const props = Object.assign({}, opts.props || {});
  let lockTaken = 0;
  const files = (opts.files || []).map(f => Object.assign({ trashed: false }, f));
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss, flush() {},
      GroupControlTogglePosition: { BEFORE: 'BEFORE' }
    },
    LockService: { getScriptLock: () => ({ waitLock() { lockTaken++; }, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: s => ({ text: s, setMimeType() { return this; } })
    },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
    DriveApp: {
      getFolderById: () => ({ getId: () => 'f1', getFiles: () => iter(files.filter(f => !f.trashed)) }),
      getFoldersByName: () => iter([]),
      createFolder: () => ({ getId: () => 'f1', getFiles: () => iter(files.filter(f => !f.trashed)) })
    }
  };
  function iter(arr) { let i = 0; return { hasNext: () => i < arr.length, next: () => wrapFile(arr[i++]) }; }
  function wrapFile(f) {
    return { getName: () => f.name, getMimeType: () => f.mime || 'text/plain', getBlob: () => ({ getDataAsString: () => f.body }), setTrashed: t => { f.trashed = t; } };
  }
  vm.createContext(ctx);
  vm.runInContext(SRC + '\n;this.__api = { doGet, doPost, safe_, isDone_, applyEntries_, importDrive_, readState_, rewriteTrips_, collectTrips_, migrate_, refreshCats_, listSh, tripsSh, catsSh };', ctx);
  return {
    api: ctx.__api, ss, sheets, files, formulaWrites,
    lockCount: () => lockTaken,
    failSetValuesOn: fn => { failOnSetValues = fn; },
    get: (q = {}) => JSON.parse(ctx.__api.doGet({ parameter: q }).text),
    post: op => JSON.parse(ctx.__api.doPost({ postData: { contents: JSON.stringify(op) } }).text)
  };
}

const PASS = 'correct horse battery staple';

test('no PASSPHRASE property: every GET and POST is refused before the lock or any sheet', () => {
  const env = makeEnv();
  const g = env.get({ pass: 'anything' });
  assert.strictEqual(g.ok, false); assert.strictEqual(g.code, 'locked'); assert.ok(!g.state);
  const p = env.post({ action: 'clearDone', pass: 'anything' });
  assert.strictEqual(p.code, 'locked');
  assert.strictEqual(env.lockCount(), 0);
  assert.strictEqual(env.sheets.length, 0);
});

test('missing or wrong passphrase is refused', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  assert.strictEqual(env.get({}).code, 'badpass');
  assert.strictEqual(env.get({ pass: PASS + 'x' }).code, 'badpass');
  assert.strictEqual(env.get({ pass: 'correct horse battery stapl' }).code, 'badpass');
  assert.strictEqual(env.post({ action: 'add', items: [{ id: 'a', name: 'Milk' }] }).code, 'badpass');
  assert.strictEqual(env.post({ action: 'add', pass: 'nope', items: [{ id: 'a', name: 'Milk' }] }).code, 'badpass');
  assert.strictEqual(env.lockCount(), 0);
  assert.strictEqual(env.sheets.length, 0, 'no sheet was created or read');
  // doGet with no event at all (run from the editor) is also refused
  assert.strictEqual(JSON.parse(env.api.doGet().text).code, 'badpass');
});

test('right passphrase returns the state and allows writes', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  const g = env.get({ pass: PASS });
  assert.strictEqual(g.ok, true); assert.deepStrictEqual(g.state.items, []);
  const p = env.post({ action: 'add', pass: PASS, items: [{ id: 'a1', name: 'Milk', qty: '2', cat: 'Dairy & Eggs' }] });
  assert.strictEqual(p.ok, true);
  assert.strictEqual(p.state.items.length, 1);
  assert.strictEqual(p.state.items[0].name, 'Milk');
});

test('bad JSON body is refused without the lock', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  const r = JSON.parse(env.api.doPost({ postData: { contents: '{not json' } }).text);
  assert.strictEqual(r.ok, false); assert.strictEqual(env.lockCount(), 0);
});

test('isDone_ accepts true and "TRUE" in any case, nothing else', () => {
  const { api } = makeEnv();
  assert.strictEqual(api.isDone_(true), true);
  assert.strictEqual(api.isDone_('TRUE'), true);
  assert.strictEqual(api.isDone_('true'), true);
  assert.strictEqual(api.isDone_(false), false);
  assert.strictEqual(api.isDone_('FALSE'), false);
  assert.strictEqual(api.isDone_(''), false);
  assert.strictEqual(api.isDone_(undefined), false);
});

test('rows stored with done = "TRUE" are cleared, logged and not treated as open', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  env.get({ pass: PASS });
  const L = env.api.listSh();
  L.appendRow(['x1', 'Eggs', '1', '', '', 'Dairy & Eggs', 'TRUE', new Date()]);
  L.appendRow(['x2', 'Bread', '1', '', '', 'Bakery', false, new Date()]);
  // adding "Eggs" again: the checked copy does not block it
  let s = env.post({ action: 'add', pass: PASS, items: [{ id: 'x3', name: 'Eggs' }] }).state;
  assert.strictEqual(s.items.filter(i => i.name === 'Eggs').length, 2);
  s = env.post({ action: 'logTrip', pass: PASS }).state;
  assert.strictEqual(s.trips.length, 1);
  assert.deepStrictEqual(s.trips[0].items.map(i => i.name), ['Eggs']);
  assert.deepStrictEqual(s.items.map(i => i.name).sort(), ['Bread', 'Eggs']);
  env.api.listSh().appendRow(['x4', 'Jam', '1', '', '', 'Pantry', 'TRUE', new Date()]);
  s = env.post({ action: 'clearDone', pass: PASS }).state;
  assert.ok(!s.items.some(i => i.name === 'Jam'));
});

test('safe_ escapes formula starts, also after spaces, tabs and line breaks', () => {
  const { api } = makeEnv();
  ['=SUM(A1)', '+1', '-1', '@x', ' =1', '\t=1', '\r=1', '\n@x', '  \t+cmd'].forEach(v => assert.strictEqual(api.safe_(v), "'" + v, JSON.stringify(v)));
  ['Milk', '2', 'a=b', ''].forEach(v => assert.strictEqual(api.safe_(v), v));
});

test('no caller value is ever written as a formula (ids, names, categories, read-back rebuilds)', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  const evil = '=IMPORTXML("http://x","//a")';
  env.post({ action: 'add', pass: PASS, items: [{ id: '=1+1', name: evil, qty: ' +1', type: '\t@x', units: '-3', cat: '\r=cat' }] });
  env.post({ action: 'inbox', pass: PASS, entries: [{ id: '=HYPERLINK("x")', type: 'trip', date: '2026-12-01', items: [{ name: ' =evil', cat: '=cat2' }] }] });
  env.post({ action: 'addCat', pass: PASS, name: '\t=newcat' });
  env.post({ action: 'toggle', pass: PASS, id: '=1+1', done: true });
  env.post({ action: 'logTrip', pass: PASS });
  // refreshCats_ and rewriteTrips_ read values back (apostrophe gone) and write them again
  env.post({ action: 'deleteTrip', pass: PASS, id: 'nothing' });
  assert.deepStrictEqual(env.formulaWrites, []);
  const s = env.get({ pass: PASS }).state;
  assert.ok(s.trips.some(t => t.id === '=HYPERLINK("x")'), 'ids still round-trip as plain text');
});

test('applyEntries_: null entries are skipped and later entries still apply', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  const bad = env.api.applyEntries_([{ id: 'e1', items: [{ name: 'Apples' }] }, null, 'junk', { id: 'e2', items: [{ name: 'Pears' }] }]);
  assert.strictEqual(bad, 2);
  const names = env.get({ pass: PASS }).state.items.map(i => i.name).sort();
  assert.deepStrictEqual(names, ['Apples', 'Pears']);
});

test('applyEntries_: duplicate items inside one entry are added once', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  env.api.applyEntries_([{ id: 'e1', items: [{ name: 'Milk' }, { name: 'milk' }, { name: 'Bread' }] }]);
  const names = env.get({ pass: PASS }).state.items.map(i => i.name);
  assert.deepStrictEqual(names, ['Milk', 'Bread']);
});

test('doPost add: duplicate items inside one request are added once, numeric ids match', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  let s = env.post({ action: 'add', pass: PASS, items: [{ id: '7', name: 'Tea' }, { id: '8', name: 'TEA' }] }).state;
  assert.strictEqual(s.items.length, 1);
  s = env.post({ action: 'toggle', pass: PASS, id: 7, done: true }).state;
  assert.strictEqual(s.items[0].done, true);
  s = env.post({ action: 'remove', pass: PASS, id: 7 }).state;
  assert.strictEqual(s.items.length, 0);
});

test('replace with an empty item list does not delete the receipt', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  env.api.applyEntries_([{ id: 'r1', type: 'trip', date: '2026-12-01', items: [{ name: 'Rice' }] }]);
  const bad = env.api.applyEntries_([{ id: 'r1', entryId: 'r1-fix', type: 'trip', replace: true, items: [] }]);
  assert.strictEqual(bad, 1);
  assert.strictEqual(env.get({ pass: PASS }).state.trips.length, 1);
});

test('importDrive_: ignores non-JSON files, trashes good files, keeps bad ones', () => {
  const env = makeEnv({
    props: { PASSPHRASE: PASS },
    files: [
      { name: 'notes.txt', body: '{"id":"t1","items":[{"name":"Should not add"}]}' },
      { name: 'good.json', body: '{"id":"g1","items":[{"name":"Oats"}]}' },
      { name: 'broken.json', body: '{nope' },
      { name: 'half.json', body: '{"entries":[{"id":"h1","items":[{"name":"Salt"}]},null]}' }
    ]
  });
  env.api.importDrive_(true);
  const byName = n => env.files.find(f => f.name === n);
  assert.strictEqual(byName('notes.txt').trashed, false);
  assert.strictEqual(byName('good.json').trashed, true);
  assert.strictEqual(byName('broken.json').trashed, false);
  assert.strictEqual(byName('half.json').trashed, false);
  const names = env.get({ pass: PASS }).state.items.map(i => i.name).sort();
  assert.deepStrictEqual(names, ['Oats', 'Salt']);
});

test('rewriteTrips_ keeps the old Trips tab when writing the new one fails', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  env.api.applyEntries_([{ id: 'r1', type: 'trip', date: '2026-12-01', items: [{ name: 'Rice' }] }]);
  env.failSetValuesOn(sh => sh.getName() !== 'Trips');
  assert.throws(() => env.api.rewriteTrips_(env.api.collectTrips_()));
  env.failSetValuesOn(null);
  assert.strictEqual(env.api.collectTrips_().length, 1);
  env.api.rewriteTrips_(env.api.collectTrips_());
  assert.deepStrictEqual(env.sheets.map(s => s.name).filter(n => /Trips/.test(n)), ['Trips']);
  assert.strictEqual(env.api.collectTrips_().length, 1);
});

test('migrate_ handles a completely blank List tab and an old List layout', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  env.api.tripsSh();
  env.ss.insertSheet('List');   // blank: no header row
  assert.doesNotThrow(() => env.api.migrate_());
  assert.strictEqual(JSON.stringify(env.ss.getSheetByName('List').data[0]), JSON.stringify(['id', 'name', 'qty', 'type', 'units', 'cat', 'done', 'addedAt']));
  const L = env.ss.getSheetByName('List');
  L.data = [['id', 'name', 'qty', 'price', 'cat', 'done'], ['a', 'Milk', '1', '3.50', 'Dairy & Eggs', true]];
  env.api.migrate_();
  const s = env.get({ pass: PASS }).state;
  assert.strictEqual(s.items.length, 1); assert.strictEqual(s.items[0].done, true);
});

test('refreshCats_: same item in any case is one row, lb kept apart, qty 0 stays 0', () => {
  const env = makeEnv({ props: { PASSPHRASE: PASS } });
  env.api.applyEntries_([{ id: 'r1', type: 'trip', items: [
    { name: 'Milk', qty: '1', cat: 'Dairy & Eggs' }, { name: 'milk', qty: '2', cat: 'Dairy & Eggs' },
    { name: 'Beef', qty: '1.5', type: 'lb', cat: 'Meat & Seafood' }, { name: 'Beef', qty: '2', type: 'Pack', units: '4', cat: 'Meat & Seafood' },
    { name: 'Gum', qty: '0', cat: 'Snacks' }
  ] }]);
  const rows = env.ss.getSheetByName('Categories').data.filter(r => r[0] === '');
  const get = n => rows.filter(r => r[1] === n).map(r => r[2]);
  assert.deepStrictEqual(get('Milk'), [3]);
  assert.deepStrictEqual(get('milk'), []);
  assert.deepStrictEqual(get('Beef').sort(), ['1.5 lb', 8].sort());
  assert.deepStrictEqual(get('Gum'), [0]);
});
