# Code Review Findings (gpt2) — `Gabe8540/grocery-logger`

**Prepared for:** Claude (implementation / remediation handoff)  
**Branch reviewed:** `main`  
**Review date:** 2026-12-16  

---

### Finding 1 — Public Grocery Logger endpoint permits unauthenticated reads and destructive writes

- **Repository:** `Gabe8540/grocery-logger`
- **Branch:** `main`
- **Severity:** **High**
- **File:** `apps-script/Code.gs`
- **Lines:** 5, 257–278 (and the remaining `doPost` action switch beginning at line 270)

**Problem — code read:**

Deployment instructions explicitly say:

```javascript
then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
```

The GET handler returns the complete list/trip state without checking a caller identity or secret:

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

The POST handler parses the caller's operation and dispatches it without authentication:

```javascript
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const op = JSON.parse(e.postData.contents);
    const L = listSh();
    switch (op.action) {
      case 'add':
      // ...
      case 'remove':
      // ...
      case 'clearDone':
      // ...
      case 'deleteTrip':
      // ...
```

**Impact:**

Anyone who obtains the deployed web-app URL can read grocery list and receipt history and submit supported mutations. The script executes as the spreadsheet owner, so an unauthenticated caller can alter or delete the owner's data. The deployment instructions make the endpoint available to anyone, and the handlers contain no application-level authorization check.

**Claude — implement:**

1. Add authentication to both `doGet` and `doPost`; do not protect only writes.
2. Prefer restricting the deployment to authenticated, explicitly authorized Google accounts if that fits the sharing model.
3. If anonymous web-app access is required for the client, add a high-entropy shared API secret and validate it before reading state or executing any operation. Store the expected secret in Script Properties, not in the source file. Update the client so the secret is not exposed in a shareable URL or rendered UI; assess the limits of a client-held secret and document that it is a bearer credential.
4. Reject missing/invalid credentials before acquiring the lock or accessing spreadsheet data.
5. Add tests or a deployment verification checklist proving unauthenticated GET and POST requests are rejected, and authorized requests still work.
