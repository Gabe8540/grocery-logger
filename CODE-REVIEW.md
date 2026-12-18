# Code Review (2026-12-16)

Reviewed by Gemini (Antigravity) for Claude:

- **High — Unauthenticated public backend**: `config.js` commits the live Google Apps Script Web App URL (`Who has access: Anyone`) to a public repo, and `apps-script/Code.gs` (`doGet` / `doPost`) has no auth check. Add a shared token check in `Code.gs` (stored in `PropertiesService`, not in `config.js`).
- **Medium — `done` boolean vs `'TRUE'` string mismatch (`Code.gs`)**: `readState_()` checks `r.done === true || r.done === 'TRUE'`, while `doPost` (`clearDone`, `logTrip`, `add`) and `applyEntries_()` only check `r.done === true`. Normalize with a helper `isDone_(v)`.
- **Low — Duplicate items within one `applyEntries_()` batch**: `open` is built once before `en.items.forEach(...)` and isn't updated as items are appended, so two identical items in the same inbox entry can both be added.

---

# Code Review (2026-12-18)

Reviewed by Gemini (Antigravity) — read-only review of all 7 files and 15 commits on `main` (public). Zero references to `grocery-list` exist anywhere in this repository.

## Findings (15: 1 High, 8 Medium, 5 Low, 1 Info)

### High

1. **[Security / Auth] Unauthenticated public Apps Script backend with live URL committed in public repo** (`apps-script/Code.gs`, lines 5, 258-336)
   - `config.js:3` commits the live Google Apps Script Web App URL (`https://script.google.com/macros/s/<REDACTED>/exec`) to a public repo, and `gpt1.md` repeats it verbatim. Deployed with `Execute as: Me` and `Who has access: Anyone`, with no auth in `doGet()` or `doPost(e)`. Any caller can read lists/receipts, trigger Drive inbox imports, or execute write/destructive actions (`add`, `toggle`, `remove`, `clearDone`, `logTrip`, `deleteTrip`, `addCat`, `removeCat`, `inbox` with `replace:true`).
   - **Recommendation:** Restrict Web App deployment access to authorized Google accounts or require a high-entropy passphrase stored in Script Properties (entered by users in `localStorage`), remove the live URL from public `config.js`/`gpt1.md`, and rotate/redeploy the Web App URL.

### Medium

2. **[Security / Injection] Incomplete spreadsheet formula-injection protection** (`apps-script/Code.gs`, lines 71, 81-82, 111-112, 123, 208)
   - `safe_()` is skipped for caller-controlled IDs (`listRow_`, `writeReceipt_`, `applyEntries_`), stripped on read-back in `refreshCats_()`, and bypassed by leading whitespace/tab/CR characters before `[=+\-@]`.
   - **Recommendation:** Apply hardened `safe_()` (matching `/^[\t\r\n ]*[=+\-@]/`) to every caller-derived cell write including IDs and `refreshCats_()`.

3. **[Reliability / Data Integrity] Inconsistent boolean `true` vs `'TRUE'` string handling for `done` column** (`apps-script/Code.gs`, lines 50, 203, 279, 294, 298)
   - `readState_()` treats both `true` and `'TRUE'` as checked, whereas `applyEntries_()`, `doPost add`, `clearDone`, and `logTrip` check only strict `r.done === true`.
   - **Recommendation:** Extract a shared helper `isDone_(v) => v === true || String(v).toUpperCase() === 'TRUE'` and use it everywhere.

4. **[Data Loss / Reliability] Inbox import trashes files despite skipped entries, swallows errors, and allows empty-array receipt deletion** (`apps-script/Code.gs`, lines 196-198, 225-238, 262)
   - `importDrive_()` processes all files without checking extension/MIME type and trashes them even if entries were skipped; empty `catch` blocks swallow parse/apply errors silently; `replace:true` with `items:[]` silently deletes an existing receipt.
   - **Recommendation:** Filter to JSON files, validate before trashing (quarantine/log invalid files), and guard `replace:true` against empty `items`.

5. **[Data Loss / Error Handling] Non-atomic delete-then-recreate in `rewriteTrips_()` and `migrate_()`** (`apps-script/Code.gs`, lines 126-132, 148-154, 162-182)
   - Deletes existing `Trips`/`List` sheets before creating and populating replacements; midpoint failures permanently lose data. `migrate_()` also throws if a tab is completely blank (`getLastColumn() === 0`).
   - **Recommendation:** Populate a temporary sheet first, verify success, then delete old and rename; guard `getLastColumn() === 0`.

6. **[Data Loss / Bug] Over-aggressive `dedupeTrips()` silently merges distinct same-day receipts** (`index.html`, lines 166-176, 284, 416)
   - Strips parentheticals and quantities when building the signature and persists deletions via `saveLocal()` on startup. Also `a.date - b.date` produces `NaN` for ISO string dates.
   - **Recommendation:** Deduplicate strictly by unique trip ID (or exact items/quantities in an explicit merge flow) and normalize dates with `new Date(t.date).getTime()`.

7. **[Data Loss / Bug] Switching to shared mode silently erases existing local-mode data** (`index.html`, lines 414-415)
   - Calls `localStorage.removeItem(KEY)` unconditionally on page load when `REMOTE` is configured.
   - **Recommendation:** Prompt the user to export/merge local data or retain it as a backup instead of auto-deleting.

8. **[Bug / State Sync] Failed remote mutations are not rolled back; premature `Synced ✓` status** (`index.html`, lines 211-225)
   - `send()` leaves failed optimistic edits displayed and cached until the next poll, and sets `Synced ✓` even while `pending > 0`.
   - **Recommendation:** Revert or force `pull()` on failure, and only show `Synced ✓` when `pending === 0`.

9. **[Bug / Input Validation] Missing validation on backup import, `localStorage` load, and click handlers** (`index.html`, lines 179, 331-333, 399-403)
   - Validate item/trip/cat shapes before assigning to state, and add null guards for `d.readd`/`d.quick` lookups.

### Low

10. **[Bug / Logic] `refreshCats_()` mixes `lb`/unit quantities, splits items by case, and treats qty `0` as `1`** (`apps-script/Code.gs`, lines 96-102).
11. **[Bug / Crash] Null dereference before guard (`en.entryId`/`en.id` read before `!en`) and intra-batch duplicate items in `applyEntries_()`** (`apps-script/Code.gs`, lines 190-193, 203-206).
12. **[Bug / Minor UX] Minor frontend defects** (`index.html`, lines 145, 160, 189, 250, 291, 310-319, 366): unused `n`, whitespace-only submit, unconfirmed `delcat`, loose unit stripping (`1.2.3`), `document.write()`, intra-batch dupes in local `add`, `#hash` not stripped, invalid dates rendering as 1969/1970.
13. **[Documentation / Repo Hygiene] Stale `README.md` docs and missing tests, CI, `LICENSE`, and `.gitignore`** (`README.md`, lines 31, 34, 40) — `Categories` outputs 3 columns (no `trips` column), Drive reads all files (not just `.json`), and access model text understates public `config.js` exposure.
14. **[Performance / API Consistency] Per-item Sheet reads in `doPost add`, inconsistent `op.id` coercion, and redundant `setup()` rebuild** (`apps-script/Code.gs`, lines 241-247, 278-323).

### Info

15. **[Hygiene / Privacy] Personal email in 4 older commit metadata entries and AI review markdown files committed on `main`** (`gpt1.md` also duplicates the live Apps Script URL verbatim; `CODE-REVIEW.md`/`gpt1.md`/`gpt2.md` are ~20% of repo size). Use GitHub's noreply email going forward.

## Strengths

- Zero HTML/DOM XSS: `index.html` consistently applies `esc()` across all dynamic `innerHTML` interpolations.
- Clean, dependency-free single-file frontend with responsive layout, dark mode, inline two-tap confirmation for destructive actions, and debounced Drive polling (20s cache).
- Uses `LockService.getScriptLock()` in `doGet()`/`doPost()` and descending row deletion in `deleteRows_()`.
- Explicit formula-injection mitigation helper (`safe_()`) present (needs the gaps above closed).
