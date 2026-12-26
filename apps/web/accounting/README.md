# Raven · local accounting

Raven is a separate accounting entry in the T3 Code fork. It uses the web client's React components, icons and layout hooks. It has its own Node server and SQLite database. It does not modify your T3 Code projects, agent accounts, settings or chat database.

## Open on Windows

Use Node.js 24.22 or newer on a trusted desktop PC. Once built, double-click **Start Raven.cmd** in this folder. Keep the console open and visit http://127.0.0.1:43771 in a modern browser. To stop the server use Ctrl+C. The packaged build includes the web assets and needs no package install. Opening the HTML file alone cannot access the books.

1. Enter a business name, review the details and create the company. Use the company switcher to add more businesses. Set the address, GSTIN and invoice prefix in **Settings → Company**. Add contacts as customers, suppliers or both.
2. In **Settings → Invoices → Edit style**, change the template manually. For **Design with AI**, answer at least one question and add a PNG or JPEG reference up to 12 MB. Remove sensitive text first. Inspect the resized image and approve sharing it with a vision model before generating. Raven can match layout, accent, font, spacing, heading alignment and rules. Check the preview and save when ready. Supply your own logo, title, terms, bank instructions, footer and UPI ID. The sample QR is for preview only. Each company has one active style. Issued documents keep their original style and party details.
3. Enter a sale or purchase. Choose the tax treatment yourself, enter GST percentages on lines and check the review screen. The rate excludes tax. Quantities are whole units. Prices and payments use integer paise. Tax rounds half up per line. For local sales, any spare paise in the split goes to SGST. Supply the supplier reference to enable the duplicate check within an April–March year.
4. Save a draft to persist it. Issue only after review. Future documents must remain drafts. An issued document is locked and posts to the ledger. Unpaid documents with no active notes can be voided. Record verified bank, UPI or cash payments manually. Reverse mistakes in the document's payment history. Reversals post offsetting entries on the original date and remain visible in the journal. They do not send refunds.
5. Use **Print / Save PDF** on a document. Select A4 and turn off browser headers and footers. Check the QR payee and remaining amount in your UPI app before sharing. A prior printout cannot update when a payment changes the balance.
6. Select a contact for invoices and a statement. **Import contacts** accepts up to 500 contacts in a CSV. Map columns, resolve duplicates and review the batch before confirming. A failed import leaves the existing contacts unchanged.

## Daily bookkeeping

If you leave an unfinished invoice, bill, quotation, purchase order, return or voucher, reopen it in the same company and browser tab. Unsaved changes appear in the corresponding register. Locking Raven, reloading or closing the tab clears them. Save an invoice or quotation as a draft to keep it across restarts.

- In **Day book**, choose a period and expand a transaction to inspect its journal lines. Type and ledger filters narrow the list while the balance panel covers the full period.
- In **Purchase bills → Capture bill from image**, choose a PNG or JPEG of one INR bill. Enter the details manually or approve sending the image to a selected vision model. Check every line, supplier, date and total against the bill before saving a purchase draft. Issue the bill separately to post it.
- In **Purchase orders**, choose a supplier and enter the items. Expected delivery is optional. Save and review, confirm the order and convert it to a draft purchase bill. Add the supplier invoice number and verify dates before issuing. Only the issued bill updates the ledger and stock. Deleting the draft bill reopens the confirmed order.
- In **Payments → New payment**, apply a single receipt or payment to one or more open documents for the same party. Check the proposed oldest dues first or set the split yourself. The full amount must be allocated. A bank receipt appears as one matching candidate. Undo the match before correcting individual allocations. Earlier unlinked reversals still require manual review.
- In **GSTR-2B matching**, start with **Try example** or prepare the regular B2B worksheet using the displayed CSV instructions. Check the recipient GSTIN and month yourself. Raven checks recognised recipient fields when present. Expand differences and inspect bills without leaving the comparison. Reviews and filters remain in memory for each company in this tab. Export before clearing the statement, locking Raven, reloading or closing the tab. This tool cannot determine ITC eligibility or submit returns.
- In **Quotations**, save a draft, review and share the PDF yourself, then mark it sent. Record the customer’s decision. Convert an accepted, unexpired quote into one linked sales draft. The customer, quoted terms and any specified payment period carry over. Check the due date yourself if you left the period blank. Only issuing the invoice posts to the ledger or moves stock.
- Use **Credit & debit notes** to record returned quantities against an issued invoice or bill. Enter returns in date order for each document so later rounding adjustments stay reversible when a period closes. A note credits a sale or debits a purchase, posts the adjustment and reverses the relevant stock movement. Its value must be positive and cannot exceed the unpaid balance. Reverse mistaken notes in reverse order when rounding depends on earlier returns. Refresh printed payment QRs after adjustments.
- In **Inventory**, create an item with an SKU, opening quantity and reorder level. Select the item on a bill or invoice to track quantities. Issuing a purchase adds stock and issuing a sale subtracts stock. Drafts and free-text lines have no stock effect. Check an item's movements to trace a change. Use weighted moving average valuation as a management estimate. Resolve missing costs or negative stock before relying on the figures.
- Use **Vouchers** for expenses, transfers between cash and bank, capital, opening balances and balanced journal entries. The available accounts depend on the voucher type. Reverse a posted voucher to preserve its history.
- In **Bank reconciliation**, load a CSV and compare it with recorded bank entries. Confirm suggested matches only after checking the date, direction, amount and reference. A match links existing entries. It never creates a payment. Undo a mistaken match before correcting the entry.
- Use **Outstanding ageing** to review unpaid sales and purchases by due date. Review and copy a reminder to send it yourself. Select a bar on **Overview** to see that month's issued sales and their current collection status.
- Choose a financial year or custom dates in **General ledger** and **Financial reports**. The trial balance shows opening balances, movements and closing balances. Profit and loss covers the period, and the balance sheet shows balances through its end date. Purchases count as costs, with stock valuation tracked separately.
- In **GST review**, select a posting month to compare documents and notes with ledger postings. Resolve flags and export the **GSTR-1** or **GSTR-3B** review workpaper. Use the workpapers to support review on the GST portal. Review input tax eligibility and statutory classifications separately.
- Review and export activity in **Audit & locks**. Set a lock through a date to block changes affecting that period. Record a reason when changing the lock. The audit history records actions and revisions. Anyone with direct access to the database can alter it.

**Ctrl K** searches the active company, including pages hidden from the sidebar. **Ctrl B** toggles navigation. Open **Settings** with **Ctrl + comma**. Set the sidebar density, visible pages and Chat startup preference under **General**. Press **Alt N** for a sales invoice, **Alt P** for a purchase bill, **Alt R** for a payment and **Alt V** for a voucher. In an item field, **Ctrl Enter** adds a line and focuses its description. Type a date as DD-MM-YYYY or use the arrow keys and Enter in the calendar.

## Chat

Select **Chat** or press **Ctrl J** to open the right panel alongside your work. Drag the divider or use its arrow keys. Double-click it to reset the width. Use the history button to reopen earlier conversations. Click the model name or press Ctrl Shift M. Search the models you enabled, star a model for quick access and press Escape to return to the composer. Use the plus menu to attach a file or start an invoice. Switching threads keeps unsent text in the current tab. New conversations and history are scoped to the active company. History is stored in this browser, outside the SQLite backups. Deleting browser data clears history.

Use **Help & shortcuts** or the book icon in Chat to search the offline Raven guide. Normal model requests include the same workflow instructions. Guide navigation works without an AI account.

Under **Settings → AI providers**, choose visible providers, an active profile and the default model and reasoning for new conversations in this browser. Changing the model in Chat affects that conversation. Invoice design uses the same enabled profiles and requires separate image approval. Keep all keys in the environment used to launch the local server. Restart Raven after changing variables.

- For a compatible Chat Completions API set `RAVEN_AI_BASE_URL` to the API root, `RAVEN_AI_MODELS` to comma-separated model IDs and `RAVEN_AI_API_KEY` to the key. Use HTTPS or a local loopback endpoint. This connection supports text only.
- Codex needs the Codex executable on PATH and a signed-in profile. Raven discovers enabled Codex profiles in local T3 settings, or uses the default Codex home. It reads cached model names and starts a temporary read-only CLI session. The browser receives profile labels and models, with no token files or home paths.
- Claude uses ANTHROPIC_API_KEY from the server environment. Opening Chat requests a model list if the key is present. API usage can incur charges.
- Ollama requires a local server on 127.0.0.1:11434 and installed models. Browser AI requires a compatible browser and may ask to download a model.

No records are attached by default. Use **Pick from page** in Chat and click a visible figure or payment row, or highlight text and choose **Ask Chat**. Review the excerpt (up to 320 characters) before confirming. Remove it with the × button. Select business totals, up to 20 open documents, or the invoice you were viewing. The composer accepts one UTF-8 CSV or text file up to 12 KB. Review the first cloud request per account and each financial attachment before sending. Later messages can include four recent exchanges from the same account, context and books revision. File contents are omitted from history, but responses may repeat sensitive data. Protect your browser profile.

For a one-line suggestion with no file or records attached, try `Quote Acme for 3 x Lantern at 200 + 18% GST` or `Invoice Acme for 2 x Lamps at 1000 + 18% GST`. Raven recognizes this format locally. Use Invoice draft for a model-assisted suggestion. Review the suggested line in the editor. The model cannot save, issue or pay documents.

Use **Settings → MCP connections → Connect an assistant** for the active company’s configuration. The seven read-only tools cover summary totals, outstanding documents, party ledgers, stock, vouchers, quotations and the Day book. For a trusted external assistant, see [read-only MCP setup](assistant/README.md) and the [companion skill](assistant/SKILL.md). The legacy tool identifiers and data folder remain compatible with earlier installations.

## Data and backups

The default Windows file is `%LOCALAPPDATA%\Aara\books.sqlite`. Use **Settings → Access & backups** to download an encrypted `.raven` file or a plain SQLite copy. Store the backup passphrase separately. There is no reset for a forgotten backup passphrase. The server also saves one snapshot daily while running with company data. This is the first successful snapshot, so later changes that day are excluded. Keep another copy on a protected separate drive and test recovery. [Restore instructions](server/RECOVERY.md) cover alternate directories, platforms and backup failures. A backup contains every company.

**Recheck** checks the daily snapshot and preserves its contents. **Verify backup** opens an encrypted download up to 64 MiB in memory and reports company and audit counts. Live books stay untouched. For larger files and full recovery testing, use the offline recovery tool in a fresh folder.

Use Raven on a trusted single-user PC. Local access is open by default. Under **Settings → Access & backups**, enable an owner passphrase to require unlocking the API. **Lock after inactivity** optionally locks an idle browser session. Save open edits before the countdown ends. Sessions also expire after 12 hours or a server restart. **Lock now** ends all owner sessions. Owner access includes every company.

With the passphrase enabled, create a separate read-only MCP key for each company you connect. Locking the UI leaves these integrations running. Revoke or replace a key under **MCP connections**. Removing the passphrase reopens local access.

The live database, automatic snapshots and browser history remain unencrypted. Protect your Windows account, disk and browser profile. The app lock cannot prevent someone with filesystem access from reading the books. Keep the server on loopback. A revision check warns when another window changes this company. Save or copy unfinished input before refreshing, then check recent transactions before retrying. The workspace interface supports future storage adapters. Hosted access, synchronization between devices and user roles are unavailable.

## Run the local service

Set an owner passphrase in Raven and stop its desktop server. From the extracted package, set **RAVEN_DATA_DIR** to the absolute path of that workspace and run:

```powershell
$env:RAVEN_DATA_DIR = 'C:\path\to\existing\raven-data'
node accounting/server/start.ts --service
```

Open http://127.0.0.1:43771 on the same machine. Set **RAVEN_PORT** before launching if you need another local port. Service mode requires the passphrase to stay enabled and allows one Raven server per data folder. Stop the service before opening the same workspace with the desktop launcher.

## From the fork

Use the repository's pinned Node version, installed dependencies and Vite+ from the repository root.

```sh
vp run build:accounting
vp run start:accounting
```

For hot reload, run `vp run dev:accounting` alongside the server on its default port. For testing, set `RAVEN_DATA_DIR` to a fresh directory before launching. Set `RAVEN_PORT` to change the production server port. The dev proxy uses the default port. Set the adapter’s RAVEN_PORT to match production.

```sh
node --test apps/web/accounting/server/*.test.ts apps/web/accounting/assistant/adapter.test.mjs
vp run check apps/web/accounting
cd apps/web/accounting
vp test run --config vite.config.ts .logic.test.
```

To package a fresh build on Windows, run the following command from the repository root. Use a new ZIP filename. Extract it before launching.

```powershell
.\apps\web\accounting\Package-Raven.ps1 -OutputPath "$env:TEMP\Raven.zip"
```

## Release limits

Use this build for a supervised pilot. It has a fixed chart of accounts and loads a full snapshot when you open or switch companies. Voucher saves use a smaller response for the changed records. Opening entries and journals use a limited set of accounts. Warehouse management, automatic stock accounting, cash refunds, year closing, statutory filing, IRN generation, payroll and online GST verification are outside this build. Invoice numbers increment per company and document kind without automatic year resets. The payment QR is unrelated to an IRP-signed QR. Tax fields, classifications, eligibility and statutory invoice requirements need professional review before use for official records.
