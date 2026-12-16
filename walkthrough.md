# Security Summary

Following a full code-level forensic audit of the HELYS hotel PMS (`diyafa/`), the following security, access-control, accounting, and reliability safeguards have been implemented and verified:

- **Desktop Link, Calendar Fetch & Mail Hardening (`diyafa/electron/security.cjs`, `diyafa/electron/main.cjs`, `diyafa/electron/main.js`, `diyafa/src/mail.js`)**:
  - Restricted external link opening (`setWindowOpenHandler`) strictly to `https:`, `http:`, and `mailto:` URLs so crafted links cannot invoke local files or OS shell handlers.
  - Hardened iCal remote fetching (`ical:fetch`) by validating URLs and resolving hostnames on every redirect hop against loopback, private LAN, link-local, cloud-metadata, and IPv6 local addresses (using pinned DNS lookup to prevent DNS rebinding), capping downloads at 5 MB, and destroying sockets on timeout.
  - Sanitized outgoing `.eml` headers against line-break/null-byte injection, validated sender and recipient email addresses, and confined temporary `.eml` file paths strictly within the OS temporary directory.
  - Hardened the LAN sync hub with byte-accurate payload size limits, bounded brute-force failure tracking that clears upon valid authentication, an explicit HTTP server error handler (`EADDRINUSE` protection), and cryptographically random sync codes (`crypto.getRandomValues`).

- **Cross-Site Scripting & Spreadsheet Formula Neutralization (`diyafa/src/utils.js`, `diyafa/src/reports.js`, `diyafa/src/ReservationModal.jsx`, `diyafa/src/pages/Reports.jsx`, `diyafa/src/pages/Owner.jsx`, `diyafa/src/App.jsx`)**:
  - Added strict hotel logo URL validation (`safeLogoUrl`) across printable reports, PDF invoices, police forms, and the application sidebar, and HTML-escaped dynamic quantities, payment references, and language attributes in printable HTML templates.
  - Neutralized leading formula characters (`=`, `+`, `-`, `@`, tab, carriage return) in XML Excel and CSV exports, added proper RFC-4180 CSV quoting, and fixed the Owner Excel export MIME type.

- **Session Persistence, Access Control & Credential Masking (`diyafa/src/storeReducer.js`, `diyafa/src/store.jsx`, `diyafa/src/App.jsx`, `diyafa/src/pages/Settings.jsx`)**:
  - Fixed the logout bypass on shared workstations by persisting an explicit logged-out marker so reloading the app keeps the user on the login screen instead of silently re-authenticating as admin.
  - Enforced role-based permission checks directly inside the state reducer for guest management, reservation edits/deletions, charge/payment deletions, and room inventory updates (limiting housekeeping updates to room condition and notes).
  - Hardened backup imports and disk hydration with an explicit domain-key whitelist and prototype-pollution stripping so imported files cannot hijack session state or overwrite internal keys.
  - Masked password inputs (`type="password"`) in Settings and the Account modal, preserved the `manager` role in Settings user lists, and synchronized local user edits after self-account updates.

- **Accounting Integrity, State Machine & Storage Durability (`diyafa/src/storeReducer.js`, `diyafa/src/utils.js`, `diyafa/electron/database.cjs`, `diyafa/src/pages/Cash.jsx`, `diyafa/src/ReservationModal.jsx`)**:
  - Corrected end-of-day cash closing (`CLOSE_DAY`) to calculate the theoretical drawer balance strictly from cash transactions rather than mixing card, transfer, and cheque receipts.
  - Enforced closed-day immutability across payment edits/deletions, cash-move deletions, cash opening changes, restaurant ticket payments, and deletions of reservations with closed-day payments.
  - Validated all payment and cash-move amounts as strictly positive finite numbers, enforced non-overlapping reservation dates and valid check-in/check-out transitions, prevented double-charging open restaurant tickets to a room folio, and aligned tax-period and daily revenue calculations with per-night dynamic pricing.
  - Serialized all SQLite database `load()` and `save()` operations through an async queue with unique temp filenames and automatic quarantine of corrupt database files.
  - Configured the workspace root `package.json`, `diyafa/vite.config.js`, and `diyafa` dependencies so the web preview runs cleanly on port 3000.

## PoC Verification

1. **Automated Security & Integrity Regression Suite (`diyafa/scripts/test-security-and-integrity.mjs`) — 14/14 passing**:
   - Verified external URL protocol filtering blocks `file://` and `javascript:` while allowing `https:` and `mailto:`.
   - Verified iCal SSRF protection rejects localhost, private LAN, and metadata IP addresses, enforces DNS-resolved IP checks, and caps payload size.
   - Verified `.eml` header sanitization strips CRLF/NUL injection and rejects path traversal filenames.
   - Verified `safeLogoUrl` and `sanitizeSpreadsheetCell` / `csvCell` block malicious URLs and neutralize spreadsheet formulas.
   - Verified `CLOSE_DAY` computes cash-only theoretical balances, closed-day immutability rejects retroactive tampering, RBAC blocks unauthorized reducer actions, check-in/check-out and overlap invariants hold, `CHARGE_TICKET_ROOM` charges only unpaid remainders once, and `IMPORT` strips unsafe keys and preserves session state.
   - Verified `database.cjs` serializes concurrent `save()` calls without corruption and quarantines corrupt SQLite files on open.
2. **Existing Domain Test Suites (`diyafa/scripts/test-*.mjs`) — 9/9 passing**:
   - All original suites (`test-ca-roles`, `test-housekeeping`, `test-maintenance`, `test-planning-availability`, `test-planning-enhancements`, `test-reservation-police-separation`, `test-settings`, `test-spaces`, `test-stay-pay`) continue to pass without regression.
3. **Production Build, Static Lint & Live Browser Verification (`http://localhost:3000`)**:
   - Confirmed `npm run build` compiles cleanly and `npm run lint` passes across all 49 files with 0 errors.
   - Verified the running app in headless Chromium at `1440×900`: completed hotel onboarding, rendered Dashboard, Maintenance (with corrected topbar title), and Settings (with masked `type="password"` input), logged out, and reloaded to confirm `__logged_out__` persists and keeps the login screen active with 0 console errors and 0 warnings.
