# Code Review Findings — `Gabe8540/grocery-logger`

**Prepared for:** Claude (implementation / remediation handoff)  
**Branch reviewed:** `main`  
**Reviewed tree:** `27c5e13aeef5f4fbed0ddd1f5cc5d1ba9577ff07`  
**Review type:** Static source-code review through the GitHub connector  
**Date:** 2026-12-16  

---

## GL-001 — High: Public Apps Script endpoint exposes grocery data and destructive operations

**Severity:** High  
**Locations:**
- `apps-script/Code.gs:1-7`
- `apps-script/Code.gs:255-365`
- `config.js:1-3`
- `index.html:~180-220` (remote API client)

### Actual code read

The deployment instructions explicitly say:

```javascript
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
```

The public frontend configuration contains the deployed Apps Script URL:

```javascript
window.SHEET_URL = 'https://script.google.com/macros/s/AKfycbwV4aPYvgIRs-p4-wrE1uFOK--2a75P3a407bxcCw-LKmvzHWRETSf_Ef8M6oXO4hLH/exec';
```

The GET handler returns the full application state and contains no authentication check:

```javascript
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
```

The POST handler dispatches directly on caller-controlled actions. Among the supported operations are `remove`, `clearDone`, `deleteTrip`, `removeCat`, and `inbox`:

```javascript
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const op = JSON.parse(e.postData.contents);
    const L = listSh();
    switch (op.action) {
      case 'remove': {
        deleteRows_(L, rows_(L).filter(r => String(r.id) === op.id).map(r => r._row));
        break;
      }
      case 'clearDone': {
        deleteRows_(L, rows_(L).filter(r => r.done === true).map(r => r._row));
        break;
      }
      case 'deleteTrip': {
        rewriteTrips_(collectTrips_().filter(t => t.id !== String(op.id)));
        refreshCats_();
        break;
      }
      ...
    }
```

### Problem

The script is deployed to execute as the spreadsheet owner while allowing anyone with the web-app URL to call it. The URL is embedded in a tracked frontend config file. Neither `doGet()` nor `doPost()` authenticates the caller.

### Impact

Anyone who obtains the URL can read the grocery list and purchase history and can invoke the write operations as the script owner. This includes deleting list rows and receipts. The endpoint is not protected by a user-specific session or API credential in the code read.

### Concrete fix for Claude

1. Do not treat the deployed Apps Script URL as a secret; it is shipped in `config.js`.
2. Restrict the deployment to the intended Google accounts if the app's sharing model permits it. Verify that the browser client still works with the selected Google sign-in requirements.
3. If public-link sharing is a requirement, put the data operations behind an authenticated backend or implement a real per-user authorization mechanism. Do not add a static “secret” to `config.js`, because every user can read it.
4. Require authorization for both GET and POST, and validate the caller's permission before reading or mutating spreadsheet data.
5. Add tests or a deployment verification checklist showing that an unauthenticated request cannot read state or invoke destructive actions.

---

## GL-002 — Low: Null inbox entries crash the batch before the null guard

**Severity:** Low  
**Locations:** `apps-script/Code.gs:188-191`

### Actual code read

```javascript
(entries || []).forEach(en => {
  // entryId (if given) is what's tracked as "already added", so a corrected receipt can reuse the receipt's id
  const key = String(en.entryId || en.id);
  if (!en || !en.id || seen.has(key) || !Array.isArray(en.items)) return;
```

### Problem

`en.entryId` is read before `!en` is checked. If an inbox payload contains `null` (or another null-like entry), the function throws a TypeError instead of skipping that entry.

### Impact

The exception aborts processing of the remaining entries in that batch. When the malformed entry comes from a Drive inbox file, `importDrive_()` catches the exception and leaves the file in place, so the same malformed batch can be retried repeatedly and valid entries after the bad entry remain unprocessed.

### Concrete fix for Claude

Move the null/type guard before any property access:

```javascript
(entries || []).forEach(en => {
  if (!en || typeof en !== 'object' || !en.id || !Array.isArray(en.items)) return;
  const key = String(en.entryId || en.id);
  if (seen.has(key)) return;
  ...
});
```

Add a regression test with a batch containing a valid entry, `null`, and another valid entry. Confirm that malformed entries are skipped and the later valid entry is still processed. If malformed entries should fail the whole batch instead, return a clear validation error without partially applying earlier entries.

---

### Source areas inspected
- `apps-script/Code.gs`, `config.js`, `index.html`.
