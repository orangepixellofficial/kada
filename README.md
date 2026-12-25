# KADA 1.6 — Base development release
Powered by Orange Pixel.

This ZIP is the independent-login local development edition, not the hosted ChatGPT Sites version. It contains frontend, backend, authentication, database schema and test sources, plus setup/start/backup tools. No real shop records or credentials are included.

## Start on Windows
1. Install Node.js 24+ from https://nodejs.org/ and restart your terminal.
2. Extract the complete ZIP into a new folder, e.g. Downloads/KADA-1.6-Base.
3. Run 01-SETUP-KADA.cmd once. Enter your chosen shop code, shop name, owner username, and a unique password (10–128 characters). Password input is masked. Keep it private.
4. Run 02-START-KADA.cmd. Leave its terminal open. Visit http://127.0.0.1:4174 on that laptop.
5. Sign in as the owner. Go to Staff & activity to create cashier or manager accounts with unique usernames and initial passwords.
6. Optionally run 03-TEST-KADA.cmd for automated tests; do not run it on a production server.
7. Run 04-BACKUP-KADA.cmd to make a consistent SQLite database backup under backups/. Treat backups as sensitive because they include business records and authentication data. Copy them to protected storage.

The shop code is part of every login. Cashiers can bill at listed prices in Cash/UPI and view their own sales. Managers can receive stock, record expenses, bill and view sales reports. Owners create accounts, manage credit, purchase prices, inventory registration, expenses, reports, settings and profit. Manager credit, product registration and profit access remain owner-only.

## Commands (all operating systems)
From the extracted directory:
- npm run setup
- npm start
- npm test
- npm run backup

No third-party npm packages are required. The Node built-in SQLite module is used. No secret API keys or external database credentials are necessary for local operation.

## Project map
- web/: application HTML, CSS, JavaScript, icons, PWA assets
- worker/api.js: billing, stock, shop, team and transaction logic
- standalone/server.mjs: independent Node.js HTTP server
- standalone/auth.mjs: password hashing, session authentication and role accounts
- standalone/login.html, login.js: customer login UI
- drizzle/: initial and transaction SQL migration files
- tests/: automated billing, inventory, access and independent HTTP login tests
- scripts/: safe interactive owner setup and database backup

The local database file is created as standalone/kada.local. Do not upload this file or backup files to GitHub or share them publicly.

## Deployment distinction
The 1.5 private hosted pilot remains at https://kada-shop-manager.craftymask32.chatgpt.site and uses ChatGPT sign-in. The 1.6 package uses independent shop-code login; it is not yet hosted publicly.
The local server binds to loopback and is not a multi-device or public service. For customer hosting, use an HTTPS reverse proxy, a supported Node server with persistent storage, KADA_ORIGIN set to the exact HTTPS origin, and KADA_DB pointing to a durable writable database file. PORT sets the server port.

Before selling to customers, complete security review (including concurrent sign-in throttling, absolute session and recovery policies), backup restoration testing, migration planning, multi-device synchronization tests, browser barcode compatibility and printer/WhatsApp tests. Phone-to-laptop barcode scanning, handwriting recognition and offline sales are not yet implemented. Do not publish demo data, untested owner-recovery flows, or an ephemeral database. The standalone edition currently provisions new shops from the local setup tool, not an online licence-payment portal.
