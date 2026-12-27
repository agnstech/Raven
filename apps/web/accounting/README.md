# Raven · local accounting

Raven is a separate accounting entry in the T3 Code fork. It uses the web client's React components, icons and layout hooks. It has its own Node server and SQLite database. It does not modify your T3 Code projects, agent accounts, settings or chat database.

## Open on Windows

Use Node.js 24.22 or newer on a trusted desktop PC. Once built, double-click **Start Raven.cmd** in this folder. Keep the console open and visit http://127.0.0.1:43771 in a modern browser. To stop the server use Ctrl+C. The packaged build includes the web assets and needs no package install. Opening the HTML file alone cannot access the books.

1. Enter a business name and a regular PAN-based GSTIN, review the details and create the company. Use the company switcher to add more businesses. Set the address, invoice prefix and default sales payment days in **Settings → Company**. This default applies to new sales invoices and quotations. Existing drafts and agreed quotation terms stay unchanged. Add contacts as customers, suppliers or both.
2. In **Settings → Invoices → Edit style**, change the template manually. For **Design with AI**, answer at least one question and add a PNG or JPEG reference up to 12 MB. Remove sensitive text first. Inspect the resized image and approve sharing it with a vision model before generating. Raven can match layout, accent, font, spacing, heading alignment and rules. Check the preview and save when ready. Supply your own logo, title, terms, bank instructions, footer and UPI ID. The sample QR is for preview only. Each company has one active style. Issued documents keep their original style and party details.
3. Enter a sale or purchase. Choose the tax treatment yourself, enter GST percentages on lines and check the review screen. The rate excludes tax. Quantities are whole units. Prices and payments use integer paise. Tax rounds half up per line. For local sales, any spare paise in the split goes to SGST. Supply the supplier reference to enable the duplicate check within an April–March year.
4. Save a draft to persist it. Issue only after review. Future documents must remain drafts. An issued document is locked and posts to the ledger. Unpaid documents with no active notes can be voided. Record verified bank, UPI or cash payments manually. Reverse mistakes in the document's payment history. Reversals post offsetting entries on the original date and remain visible in the journal. They do not send refunds.
5. Use **Print / Save PDF** on a document. Select A4 and turn off browser headers and footers. Check the QR payee and remaining amount in your UPI app before sharing. A prior printout cannot update when a payment changes the balance.
6. Select a contact for invoices and a statement. **Import contacts** accepts up to 500 contacts in a CSV. Map columns, resolve duplicates and review the batch before confirming. A failed import leaves the existing contacts unchanged.

## Daily bookkeeping

Navigate with the sidebar or Ctrl K. Turn on **Settings → General → Workspace tabs** to keep a tab per section. With a tab focused, use Left or Right to switch, Home or End to jump and Delete or × to close. Overview stays open. The curved arrow reopens the last closed tab. Switching companies resets the tab strip. Returning to bill capture, payment allocation or a Chat suggestion opens the register without replaying the action.

If you leave an unfinished invoice, bill, quotation, purchase order, return or voucher, reopen it in the same company and browser tab. Unsaved changes appear in the corresponding register. Locking Raven, reloading or closing the tab clears them. Save an invoice or quotation as a draft to keep it across restarts.

- On **Sales invoices** and **Purchase bills**, paste a spreadsheet range into an editable line field. Copy **Description, Qty, Rate** with optional **GST**, or **Description, HSN/SAC, Qty, Unit, Rate, GST** in that order. Include headers if omitting GST from the longer layout. Use whole quantities and pre-tax rates. Invalid rows reject the entire paste. The document limit is 500 lines. Pasting appends manual lines with no stock movement. Use **Undo paste** before editing lines or tax treatment. Enter and Shift+Enter move between cells, and Up and Down move between rows.
- In **Day book**, choose a period and expand a transaction to inspect its journal lines. Type and ledger filters narrow the list while the balance panel covers the full period.
- In **Purchase bills → Capture bill from file**, choose one INR invoice with up to 50 lines. Use a PNG, JPEG or unlocked PDF up to 12 MB. For PDFs of up to 20 pages, select one to five pages from a single bill including its grand total. Raven renders them locally. Check for missing text or images. Enter manually to keep everything local, or review the exact JPEGs and approve sending only those to an image-capable model. Some models only accept a single image.
- For a spreadsheet, choose an XLSX workbook or UTF-8 CSV up to 2 MB. Use the CSV template or include Description, Qty and Rate columns. Use YYYY-MM-DD dates, whole quantities, pre-tax rates and combined GST percentages. Keep bill numbers and HSN/SAC as text. Use one INR bill per sheet with up to 50 items. Workbooks can contain up to 10 sheets, each within 200 rows and 40 columns. Replace formulas with values before importing. Select a sheet, check the original values and choose **Review bill**. Spreadsheet capture runs on the device without an AI provider.
- Under **GST on the bill**, compare the printed CGST, SGST and IGST totals with Raven. In a spreadsheet, use **Bill CGST**, **Bill SGST** and **Bill IGST** for rupee amounts across the entire invoice. Leave missing amounts blank. A printed zero counts as a value. Raven blocks the captured draft if an entered component differs, even by one paise. Check the tax treatment, rates and source document. These amounts are review checks only. The draft stores the selected treatment and line rates.
- The review can select an existing supplier when exactly one eligible contact matches a regular supplier GSTIN. Verify the contact, printed GSTIN, reference, dates, HSN/SAC, units, tax treatment, each line and total against the original. A GSTIN check is offline. The draft does not store the file or edit the supplier. Issue the draft separately to post it.
- In bill review, choose **Link stock** on a line and search by SKU, name or HSN/SAC. Raven keeps the bill’s description, price, GST and classification. A blank unit takes the stock unit. For different units, review the quantity and rate yourself or choose **Unlink**. Only linked lines change stock when you post the bill. Leave freight and other charges unlinked.
- In **Purchase orders**, choose a supplier and enter the items. Expected delivery is optional. Save and review, confirm the order and convert it to a draft purchase bill. Add the supplier invoice number and verify dates before issuing. Only the issued bill updates the ledger and stock. Deleting the draft bill reopens the confirmed order.
- Use **Advances & refunds** for customer deposits or supplier prepayments. Apply a portion to an issued document for the same contact or refund unused funds. Applications reduce outstanding dues without moving cash again. Customer funds use Other liabilities and supplier funds use Other assets. Undo bank matches before corrections. Reverse applications and refunds before reversing the original entry. **GST review > Advances** lists movements for review without calculating advance tax or modifying filing totals.
- In **Settings > Import data > Import balances**, import up to 500 eligible account balances from a UTF-8 CSV in rupees. Check the posting date and the offset to Opening equity. One failed row cancels the batch. Reverse an incorrect opening in Vouchers before replacing it. This does not migrate open documents, stock or the old journal.
- In **Year-end close**, review the trial balance, outstanding checks and the next April opening worksheet. Only posted entries count. Verify stock valuation and tax adjustments before closing. The close locks dates through 31 March and records a reason. Raven carries balances continuously. The worksheet groups historical profit or loss for presentation only. Do not repost the worksheet. Reopen by changing the lock in **Audit & locks**.
- In **Payments → New payment**, apply a single receipt or payment to one or more open documents for the same party. Check the proposed oldest dues first or set the split yourself. The full amount must be allocated. A bank receipt appears as one matching candidate. Undo the match before correcting individual allocations. Earlier unlinked reversals still require manual review.
- In **GSTR-2B matching**, use **Try example** or choose the statement month and load a regular B2B worksheet as UTF-8 CSV. Check the recipient GSTIN and month yourself. Expand a discrepancy, inspect the bills and choose **Follow up** or **Reviewed**. Changed bill details can return a discrepancy to **To review**. Counts cover all groups. **Filtered totals** and **Export filtered CSV** cover all rows in the filtered groups, with differences shown once per group in the CSV. Reviews stay in memory per company in this browser tab. Export before replacing or clearing the statement, locking Raven, reloading or closing the tab. Review decisions leave the books unchanged and cannot establish ITC eligibility.
- In **Quotations**, save a draft, review and share the PDF yourself, then mark it sent. Record the customer’s decision. Convert an accepted, unexpired quote into one linked sales draft. The customer, quoted terms and any specified payment period carry over. Check the due date yourself if you left the period blank. Only issuing the invoice posts to the ledger or moves stock.
- Use **Credit & debit notes** to record returned quantities against an issued invoice or bill. Enter returns in date order for each document so later rounding adjustments stay reversible when a period closes. A note credits a sale or debits a purchase, posts the adjustment and reverses the relevant stock movement. Its value must be positive and cannot exceed the unpaid balance. Reverse mistaken notes in reverse order when rounding depends on earlier returns. Refresh printed payment QRs after adjustments.
- In **Inventory**, create an item with an SKU, opening quantity and reorder level. Optionally enter a 4-, 6- or 8-digit HSN/SAC. Selecting the item in a quotation, purchase order, invoice or bill copies the code to that line. Editing the default leaves existing documents unchanged. Check the classification separately. Inventory and stock valuation searches accept the code.
- Issuing a purchase adds stock and issuing a sale subtracts stock. Drafts and free-text lines have no stock effect. Check an item's movements to trace a change. Use weighted moving average valuation as a management estimate. Resolve missing costs or negative stock before relying on the figures.
- In **Inventory → Reconciliation**, set the dates to compare opening stock, linked purchases, cost of sales and closing stock. Check unlinked lines and differences against the Purchases ledger by bill. Values exclude GST and reflect active returns. Missing costs, negative stock or unexplained differences can prevent a profit estimate. The estimate leaves the ledger and financial reports unchanged.
- Open **General ledger → Chart of accounts → New account** or **Manage accounts** from a voucher. Check the name and report group before choosing **Create account**. Both are permanent. **Archive** hides a custom account from new vouchers and preserves its history. Use **Restore** to use it again.
- In **Vouchers**, manual journals accept active custom accounts in Expenses, Other income, Other assets, Other liabilities and Capital. Expense vouchers can use an Expenses account against Cash or Bank. Opening balances accept Cash, Bank, other assets, other liabilities and capital, with one active opening per account. Transfers and owner capital vouchers use built-in accounts. Reverse a mistaken posting to preserve its history.
- **Overview → Expense review** checks unreversed expenses across all dates. Possible duplicates share the date, amount, expense account, payment account and reference (or memo if both references are blank). High amounts are at least three times the median of the last five expenses on that account from earlier dates. Compare the vouchers before making corrections. Flags alone change nothing.
- In **Bank reconciliation**, choose **Open CSV or PDF**. Preview up to 5,000 transactions from a UTF-8 CSV or a text PDF up to 2 MB. PDFs need aligned headings on every page, one transaction per line, up to 100 pages. Enter the PDF password locally when prompted. Numeric running balances, if present, must agree with transaction amounts. Scans, images, wrapped lines and unsupported layouts need CSV instead. Use separate Debit and Credit columns or a signed Amount, negative for money out. Confirm suggested matches only after checking the date, direction, amount and reference. A match links existing entries. It never creates a payment. Undo a mistaken match before correcting the entry.
- Use **Outstanding balances** to review unpaid sales and purchases by due date. Review and copy a reminder to send it yourself. Hover over each colour on **Overview** to inspect its amount and share of monthly net sales. With a month focused, use Up and Down to cycle amounts and Escape to dismiss. Select a bar to see that month's issued sales and their current collection status.
- Choose a financial year or custom dates in **General ledger** and **Financial reports**. The trial balance shows opening balances, movements and closing balances. Profit and loss covers the period, and the balance sheet shows balances through its end date. Purchases count as costs, with stock valuation tracked separately.
- Raven checks the format, state code and checksum of regular PAN-based GSTINs offline. New invalid IDs block saving and CSV imports. Raven requires a regular GSTIN for each new company and when changing a company GSTIN. Unchanged legacy IDs can be retained, including blanks. Contacts may have blank IDs or special registrations flagged for review. Verify registration status separately.
- In **GST review**, select a posting month to compare documents and notes with ledger postings. Resolve flags and export the **GSTR-1** or **GSTR-3B** review workpaper. Use the workpapers to support review on the GST portal. Review input tax eligibility and statutory classifications separately.
- In **E-invoice & e-way bills**, open **Details** for an issued sale. Review the saved invoice details and record an externally issued IRN or individual e-way bill. The register accepts 12 or 14 digits for individual bills ([GSTN advisory](https://docs.ewaybillgst.gov.in/Documents/ewb_no_14digits_advisory.pdf)). Import CSV identifier columns as text in spreadsheets to preserve leading zeros. Raven does not submit, verify or cancel anything on the portals.
- Use **Mark inactive** for an entry mistake or an existing portal cancellation. Record a reason. Correct mistakes by adding a new reference. Cancelled numbers cannot be reused. Active references block voiding. History stays available after voiding. These local changes are audited and leave postings untouched, including in locked periods.
- In **Overview → Recent transactions**, choose **View all** to browse 50 rows at a time. Use **Next**, **Previous** or enter a page number and choose **Go**. The same controls work in **Audit & locks** and **Day book**. CSV exports include every filtered result across all pages.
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

For a one-line suggestion with no file or records attached, try `Quote Acme for 3 x Lantern at 200 + 18% GST` or `Invoice Acme for 2 x Lamps at 1000 + 18% GST`. Raven recognizes this format locally. Add **local**, **interstate** or **no GST** and use a unique existing customer name for a complete draft. The model can suggest a line for review in the editor. Model output cannot save, issue or pay documents.

**Chat permissions** start at **Supervised**. Switching conversations or reloading resets the selection. A change to a higher permission requires approval.

- **Supervised** asks before saving each change.
- **Auto-accept edits** can save complete one-line sales invoice and quotation drafts.
- **Auto** can also convert accepted, unexpired quotations or confirmed purchase orders by number.
- **Full access** also allows marking quotations sent or accepted and confirming purchase orders. Only supported local requests can run. Posting, possible duplicates, ambiguous matches, declines and sharing financial records still require review.

Try “Invoice from QT-00001” or “Bill from PO-00001”. You can also select an eligible source in **New invoice** or **New bill**. Conversion links one editable draft. Check the due date, quantities and amounts before posting. “How much cash came in?”, “Show low stock” and “Draft a payment reminder for Acme” work locally without attachments. Reminders are never sent automatically.

Under **Settings → Import data**, expand **Moving from TallyPrime or BUSY?** for source export links, column mapping and checks. Test the contact and opening balance imports in a separate company. Keep the old books for stock, historical transactions and bill-wise dues.

Choose **Draft an expense** or type `/expense ₹1,250 for office supplies by UPI yesterday` without attachments or selected records. Look for **Expense · On this PC**. Raven prepares one expense locally without a model. Specify cash, bank or UPI (recorded as Bank). The date defaults to today. Check any possible duplicate, then choose **Review in vouchers**. Finish or discard an unfinished voucher first. Choose **Review voucher**, verify the date, memo, accounts and amount, then choose **Post voucher**.

For a completed transfer against one document, choose **Draft a receipt** or **Draft a supplier payment**. Try `/receipt ₹1,250.50 for INV-00001 by UPI today` or `/payment 750 for INV-PUR-00001 by bank yesterday`. Replace the example with the exact Raven document number. These commands run locally without attachments or a model. Check the contact, date, amount and method, add a reference and check any duplicate warning before confirming. If the books change, prepare a new suggestion. Confirmation records the transfer in your books. Raven never sends money.

Use **Settings → MCP connections → Connect an assistant** to download configuration for the active company. Keep any private key separate from the JSON. The eight read-only tools cover summary totals, outstanding documents, party ledgers, stock, vouchers, quotations, advances and the Day book. For a trusted external assistant, see [read-only MCP setup](assistant/README.md) and the [companion skill](assistant/SKILL.md). The legacy tool identifiers and data folder remain compatible with earlier installations.

## Data and backups

The default Windows file is `%LOCALAPPDATA%\Aara\books.sqlite`. Use **Settings → Access & backups** to download an encrypted `.raven` file or, when live encryption is off, a plain SQLite copy. Store the backup passphrase separately. There is no reset for a forgotten backup passphrase. The server also saves one snapshot daily while running with company data. This is the first successful snapshot, so later changes that day are excluded. Keep another copy on a protected separate drive and test recovery. [Restore instructions](server/RECOVERY.md) cover alternate directories, platforms and backup failures. A backup contains every company.

**Recheck** validates the daily snapshot. For a `.raven` file up to 64 MiB, **Verify backup** checks it in memory and reports company and audit counts. After you set an owner passphrase, **Restore backup → Restore to new folder** checks the file and writes an unencrypted copy beside the current workspace. Your current books stay open and unchanged. Copy the new folder path, save your work, stop Raven and set `RAVEN_DATA_DIR` to that path before restarting locally. Set an owner passphrase again and check the restored books. Use the [offline recovery tool](server/RECOVERY.md) for larger files.

Use Raven on a trusted PC. Local access is open by default. Under **Settings → Access & backups**, enable an owner passphrase to require unlocking the API. **Lock after inactivity** optionally locks an idle browser session. Save open edits before the countdown ends. Sessions also expire after 12 hours or a server restart. **Lock now** ends all owner and staff sessions. Owner access includes every company.

After setting the owner passphrase, open **Team accounts → Add account**. Choose one company per username. Leave the username empty to sign in as the owner. Each role can read and export the entire assigned company, including audit history.

| Role        | Additional access                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| Viewer      | None                                                                                                              |
| Entry clerk | Create and edit sales invoice and purchase bill drafts                                                            |
| Accountant  | Manage contacts and stock, post and reverse routine transactions, reconcile the bank and record portal references |

Only the owner manages companies, accounts in the chart of accounts, opening vouchers, period locks, backups, team access, Chat and integrations. Editing a team account signs out all its sessions. Remove staff accounts before turning off the owner passphrase. **Sign out** ends the current browser session, including other tabs using it. Save work first.

Use separate browser profiles for each person. Tabs in one profile share a sign-in and locally stored data such as Chat history. These permissions apply to Raven's UI and local API. By default, anyone with the database file can read the books. Restrict access to the Windows account and workspace folder. The server listens on this PC only. Restoring a books backup requires setting up access and team accounts again.

Under **Active sessions**, choose **Refresh** to see owner and team sign-ins, last activity and expiry times. Each team session shows the username, role and assigned company. **Sign out** ends just that session. Unsaved edits there may be lost. The account can sign in again until you remove it or change its passphrase.

With the passphrase enabled, create a separate read-only MCP key for each company you connect. Locking the UI leaves these integrations running. Revoke or replace a key under **MCP connections**. Removing the passphrase reopens local access.

On Windows, set an owner passphrase, then choose **Settings → Access & backups → Turn on encryption**. Set a separate backup passphrase and store it somewhere safe. This creates a verified `.raven` copy now and encrypts future daily and pre-upgrade snapshots. Prior copies keep their original protection. Run the service under the same Windows account. [Recovery and key changes](server/RECOVERY.md) explains the Windows account dependency and how to restore on another PC.

For optional **live encryption**, turn on encrypted automatic backups first. Choose **Encrypt live books**, save a separate live passphrase and restart the Raven server under the same Windows account. Confirm **Live books encrypted** in Settings. The [offline recovery instructions](server/RECOVERY.md) cover interrupted changes and moving to another PC.

Live books and automatic backups start as plain SQLite. Live encryption covers the books database and its transactions. Access settings, old copies, browser history and exports remain separate. Protect your account, disk and browser profile. Programs running as the same Windows user can also unlock the books. Keep the server on loopback. Team roles work on this PC. Remote access and synchronization between devices are unavailable.

When another session changes the company, choose **Refresh books** in the banner. This keeps unfinished drafts in the same browser tab. A browser reload still clears them. If another person changed the same invoice, bill, quotation, purchase order or invoice style, compare the versions first. **Keep my edits** keeps your entire version for review. Saving it later replaces the other edits. **Discard my edits** accepts the saved version. You can copy your text before discarding edits to a deleted or finalized document. **Cancel refresh** leaves all choices unapplied. After a lost connection, check **Audit & locks** before retrying a save.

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

To package a fresh build on Windows, run the following command from the repository root. Packaging uses npm and tar to verify and bundle the pinned Windows SQLite driver. For source development, run `apps/web/accounting/Install-RavenSqlite.ps1` before testing live encryption. Use a new ZIP filename. Extract it before launching.

```powershell
.\apps\web\accounting\Package-Raven.ps1 -OutputPath "$env:TEMP\Raven.zip"
```

## Release limits

Use this build for a supervised pilot. On open, refresh or company switch, the browser parses numbered batches as they arrive over the local connection. It opens the books only after receiving the final batch count and revision. Ordinary JSON clients can still use gzip. The browser holds the full selected company, including audit history, in memory. Large companies can take time and memory to open. Saves to an existing company normally return incremental changes and an audit event. Company creation and retries of already committed requests return a full snapshot. If a transfer stops, refresh and check recent entries before retrying.

Custom accounts use the five report groups listed above. Warehouse management, automatic stock accounting, cash refunds for settled invoices, statutory filing, IRN generation, payroll and online GST verification are outside this build. Invoice numbers increment per company and document kind without automatic year resets. The payment QR is unrelated to an IRP-signed QR. Tax fields, classifications, eligibility and statutory invoice requirements need professional review before use for official records.
