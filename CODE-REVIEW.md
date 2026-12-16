# Code Review (2026-12-16)

Reviewed by Gemini (Antigravity) for Claude:

- **High — Unauthenticated public backend**: `config.js` commits the live Google Apps Script Web App URL (`Who has access: Anyone`) to a public repo, and `apps-script/Code.gs` (`doGet` / `doPost`) has no auth check. Add a shared token check in `Code.gs` (stored in `PropertiesService`, not in `config.js`).
- **Medium — `done` boolean vs `'TRUE'` string mismatch (`Code.gs`)**: `readState_()` checks `r.done === true || r.done === 'TRUE'`, while `doPost` (`clearDone`, `logTrip`, `add`) and `applyEntries_()` only check `r.done === true`. Normalize with a helper `isDone_(v)`.
- **Low — Duplicate items within one `applyEntries_()` batch**: `open` is built once before `en.items.forEach(...)` and isn't updated as items are appended, so two identical items in the same inbox entry can both be added.
