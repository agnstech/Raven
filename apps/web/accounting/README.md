# Raven · local accounting

Raven is a separate accounting entry in the T3 Code fork. It uses the web client's React components, icons and layout hooks. It has its own Node server and SQLite database. It does not modify your T3 Code projects, agent accounts, settings or chat database.

## Open on Windows

Use Node.js 24.22 or newer. Once built, double-click **Start Raven.cmd** in this folder. Keep the console open and visit http://127.0.0.1:43771 in a modern browser. To stop the server use Ctrl+C. The packaged build includes the web assets and needs no package install. Opening the HTML file alone cannot access the books.

1. Enter a business name. Use the company switcher to add more businesses. Set addresses, GSTIN and invoice prefix in **Settings**. Contacts may be customers, suppliers or both.
2. In **Invoice design**, choose Modern, Classic or Minimal. Set an accent, title, logo, terms, bank instructions, extra text, footer and UPI ID. The preview has a non-payable example QR. Each company has one active design. Issued documents retain their original parties and design.
3. Enter a sale or purchase. Choose the tax treatment yourself, enter GST percentages on lines and check the review screen. The rate excludes tax. Quantities are whole units. Prices and payments use integer paise. Tax rounds half up per line. For local sales, any spare paise in the split goes to SGST. Supply the supplier reference to enable the duplicate check within an April–March year.
4. Save a draft to persist it. Issue only after review. An issued document is locked and posts to the ledger. Unpaid documents can be voided. Record verified bank, UPI or cash payments manually. Reverse mistakes in the document's payment history. Reversals post offsetting entries on the original date and remain visible in the journal. They do not send refunds.
5. Use **Print / Save PDF** on a document. Select A4 and turn off browser headers and footers. Check the QR payee and remaining amount in your UPI app before sharing. A prior printout cannot update when a payment changes the balance.
6. Select a contact for invoices and a statement. **Import contacts** accepts up to 500 contacts in a CSV. Map columns, resolve duplicates and review the batch before confirming. A failed import leaves the existing contacts unchanged.

## Daily bookkeeping

- In **Inventory**, create an item with an SKU, opening quantity and reorder level. Select the item on a bill or invoice to track quantities. Issuing a purchase adds stock and issuing a sale subtracts stock. Drafts and free-text lines have no stock effect. Check an item's movements to trace a change.
- Use **Vouchers** for expenses, transfers between cash and bank, capital, opening balances and balanced journal entries. The available accounts depend on the voucher type. Reverse a posted voucher to preserve its history.
- In **Bank reconciliation**, load a CSV and compare it with recorded bank entries. Confirm suggested matches only after checking the date, direction, amount and reference. A match links existing entries. It never creates a payment. Undo a mistaken match before correcting the entry.
- Use **Outstanding ageing** to review unpaid sales and purchases by due date. Review and copy a reminder to send it yourself. Select a bar on **Overview** to see that month's issued sales and their current collection status.
- Check journal entries, account activity and the trial balance in **General ledger**. **Financial reports** includes profit and loss, balance sheet and GST totals. Purchases count as costs and stock has no assigned asset value. The reports reflect only balances and transactions entered here. The GST summary does not check credit eligibility.
- Review and export activity in **Audit & locks**. Set a lock through a date to block changes affecting that period. Record a reason when changing the lock. The audit history records actions and revisions. Anyone with direct access to the database can alter it.

**Ctrl K** searches the active company. **Ctrl B** toggles navigation. **Alt N** starts an invoice. Keyboard shortcuts depend on the browser.

## Chat

Use Ctrl J or select Chat. Click the model name or press Ctrl Shift M. Choose a provider profile from the left rail or the account menu, then pick a model and reasoning effort. Search across profiles, star a model for quick access and press Escape to return to the composer. Use the plus menu to attach a file or start an invoice. Switching threads keeps unsent text in the current tab. New conversations and history are scoped to the active company. History is stored in this browser, outside the SQLite backups. Deleting browser data clears history.

- Codex needs the Codex executable on PATH and a signed-in profile. Raven discovers enabled Codex profiles in local T3 settings, or uses the default Codex home. It reads cached model names and starts a temporary read-only CLI session. The browser receives profile labels and models, with no token files or home paths.
- Claude uses ANTHROPIC_API_KEY from the server environment. Opening Chat requests a model list if the key is present. API usage can incur charges.
- Ollama requires a local server on 127.0.0.1:11434 and installed models. Browser AI requires a compatible browser and may ask to download a model.

No records are attached by default. Select business totals, up to 20 open documents, or the invoice you were viewing. The composer accepts one UTF-8 CSV or text file up to 12 KB. Review the first cloud request per account and each financial attachment before sending. Later messages can include four recent exchanges from the same account, context and books revision. File contents are omitted from history, but responses may repeat sensitive data. Protect your browser profile.

Choose Invoice draft to describe one sales item with a customer, whole quantity, unit price and GST percentage. Review the suggested line in the editor. The model cannot save, issue or pay documents.

For an external assistant, see [read-only MCP setup](assistant/README.md) and the [companion skill](assistant/SKILL.md). The legacy tool identifiers and data folder remain compatible with earlier installations.

## Data and backups

The default Windows file is `%LOCALAPPDATA%\Aara\books.sqlite`. Use **Settings → Download all books** for a current copy. The server also saves one snapshot daily while running with company data. This is the first successful snapshot, so later changes that day are excluded. Keep another copy on a protected separate drive and test recovery. [Restore instructions](server/RECOVERY.md) cover alternate directories, platforms and backup failures. A backup contains every company.

This release assumes one trusted user on one PC. The database and backups are unencrypted. Other processes on this machine can access the local API. There is no login or user-level access control. Do not expose it on a network or use a shared public PC. Other tabs can go stale. Refresh after a conflict and recheck recent transactions before retrying. Company switching is a data filter, not an authorization boundary.

## From the fork

Use the repository's pinned Node version, installed dependencies and Vite+ from the repository root.

```sh
vp run build:accounting
vp run start:accounting
```

For hot reload, run `vp run dev:accounting` alongside the server on its default port. For testing, set `RAVEN_DATA_DIR` to a fresh directory before launching. Set `RAVEN_PORT` to change the production server port. The dev proxy and read-only adapter expect the default port.

```sh
node --test apps/web/accounting/server/*.test.ts apps/web/accounting/assistant/adapter.test.mjs
vp run check apps/web/accounting
cd apps/web/accounting
vp test run --config vite.config.ts conversations.logic.test.ts contactImport.logic.test.ts financialStatements.logic.test.ts ageing.logic.test.ts
```

## Release limits

Use this build for a supervised pilot. It has a fixed chart of accounts, reads a company snapshot at a time and has no verified large-book performance target. Opening entries and journals use a limited set of accounts. There is no stock valuation, warehouse management, credit or debit note workflow, year closing, statutory filing, IRN generation, payroll or GST validation service. Invoice numbers increment per company and document kind without automatic year resets. The payment QR is unrelated to an IRP-signed QR. Tax fields, classifications, eligibility and statutory invoice requirements need professional review before use for official records.
