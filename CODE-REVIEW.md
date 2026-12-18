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

---

## Follow-up (2026-12-18)

Tests: `node --test tests/*.test.js` runs Code.gs in Node against in-memory stand-ins for the Apps Script services (16 pass, 0 fail). The page was run in Chromium with a stubbed backend at 402x874, 834x1194 and 1280x800. The real Apps Script deployment was not run or redeployed from here.

2026-12-18 findings:

1. High, unauthenticated backend: Fixed in 18cd310 and cd1f3c4. `doGet` and `doPost` check the `PASSPHRASE` script property before the lock and before any sheet access; with the property unset every request is refused (fail closed). The page asks for the passphrase once, keeps it in localStorage, sends it in the POST body or GET query, and asks again after a wrong-passphrase answer. Needs Gabe: see "Steps for Gabe" below. The old URL stays readable in git history and stays an open backend until that deployment is archived.
2. Medium, formula injection: Fixed in 18cd310. `safe_()` now matches leading spaces, tabs and line breaks, and is applied to ids, Imported keys, and the values that `refreshCats_()` and `migrate_()` write back.
3. Medium, `true` vs `'TRUE'`: Fixed in 18cd310. `isDone_()` is used in `readState_`, `applyEntries_`, `add`, `clearDone` and `logTrip`.
4. Medium, inbox import: Fixed in 18cd310. Only `.json` files are read; a file with an invalid entry stays in the folder (its valid entries are still added); read errors go to the Executions log; `replace:true` with empty `items` is refused.
5. Medium, non-atomic rebuilds: Fixed in 18cd310. `rewriteTrips_()` and `migrate_()` write a temporary tab, then delete the old tab and rename; a blank tab no longer throws.
6. Medium, `dedupeTrips()`: Fixed in cd1f3c4. Trips merge only by id or by same day with exactly the same names, qty, type and units; dates are compared as times.
7. Medium, shared mode erases local data: Fixed in cd1f3c4. The `localStorage.removeItem(KEY)` call is gone; the old on-device list stays as a backup.
8. Medium, failed saves not rolled back: Fixed in cd1f3c4. A failed save restores the last list from the Sheet and reloads it; "Synced" shows only when no save is pending.
9. Medium, missing validation: Fixed in cd1f3c4. `cleanState()` filters saved data and backup files item by item; quick-add and re-add have null guards.
10. Low, `refreshCats_()`: Fixed in 18cd310. Items merge by name in any letter case, lb amounts stay in their own row, a qty of 0 stays 0.
11. Low, null entry and intra-batch duplicates in `applyEntries_()`: Fixed in 18cd310. The guard runs before `en.entryId` is read; the open-items set is updated after each append.
12. Low, frontend defects: Fixed in cd1f3c4 for unused `n`, whitespace-only submit, unconfirmed category delete, `1.2.3` units, `#hash` in the share link and 1970 dates (now "Unknown date"). Not a bug: `document.write()` (index.html:144) loads a same-origin script synchronously so `SHEET_URL` exists before the main script runs; Chrome only blocks cross-origin writes on slow connections. Not a bug: duplicate items in one local `add` (index.html `apply`) are already caught, because each push goes into `s.items` before the next item is checked.
13. Low, docs and hygiene: Fixed in c5a980e for the Categories layout, the `.json` inbox rule and the access model. Tests added in 18cd310 (`tests/code-gs.test.js`). Needs Gabe: pick a LICENSE if you want one. No `.gitignore` or CI added: the repo has no build output and no dependencies.
14. Low, `add` per-item reads and `op.id` coercion: Fixed in 18cd310. `add` reads the List once; `toggle` and `remove` compare `String(op.id)`. Not a bug: `setup()` runs `rebuildTrips()` on purpose to re-align the receipt groups; it is run by hand, once.
15. Info, commit email and review files: Needs Gabe. Five commits in the last 50 use a non-noreply author email; history is not rewritten. Set `git config user.email` to your GitHub noreply address for future commits. The Apps Script URL in `gpt1.md` is redacted in c5a980e (it stays in history). Deleting the review markdown files is your call.

2026-12-16 items:

- High, unauthenticated backend: same fix as item 1 above.
- Medium, `done` mismatch: same fix as item 3 above.
- Low, duplicate items in one `applyEntries_()` batch: same fix as item 11 above.

### Steps for Gabe

1. Open the Sheet, then **Extensions → Apps Script**. Replace `Code.gs` with the new `apps-script/Code.gs` and save.
2. **Project Settings → Script Properties → Add script property**: `PASSPHRASE` = a long random phrase (at least 5 random words). Save. Do not put it in the repo.
3. **Deploy → New deployment → Web app**, Execute as: Me, Who has access: Anyone. Copy the new `/exec` URL.
4. Run **setup** once from the editor.
5. Put the new URL in `config.js` (or send it to Claude) and push. Wait about a minute for GitHub Pages.
6. Open the page, enter the passphrase, check that the list loads. Give the passphrase to the people who share the list.
7. **Deploy → Manage deployments**: archive the old deployment. Until you do, the old URL (in git history and the current `config.js`) still answers without a passphrase.
