# Connect an external assistant to Raven

Use this read-only [stdio MCP adapter](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) with a trusted desktop client on the same machine as Raven. The client launches Node.js 24.22 or newer. Leave `adapter.mjs` inside the Raven installation so it can load the shared accounting modules. No package installation is required.

## Guided setup

In Settings, open MCP connections for the intended company. Choose **Create MCP key** if local access is protected and no key is active. Copy the private key before closing the dialog and save it in a password manager. **Set up MCP** reopens the configuration without revealing the key. Replacing or revoking a key invalidates the old one immediately.

Choose a client and download or copy the JSON. Merge the company-specific entry into the existing file, preserving other servers and inputs. Neither download includes a private key. Use the same PC as Raven.

- **VS Code** · Run **MCP: Open User Configuration** and merge both the server and any inputs. Paste the raw key into the masked prompt. [VS Code input variables](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) require local input support and cannot be forwarded to Copilot harness sessions.
- **Desktop** · Choose a client supporting [local mcpServers configuration](https://modelcontextprotocol.io/docs/develop/connect-local-servers). For protected access, supply the raw key through a protected per-server environment setting named `RAVEN_ACCESS_KEY`. Check that your client passes it to the adapter. Avoid a shared global environment variable.

Keep Raven running, reload the client and compare the company UUID returned by `aara_summary` with Settings. Clear the clipboard after using the key.

## Manual setup for one company

1. Start Raven and verify the company name in the sidebar. Copy its lowercase UUID from **Settings → MCP connections → Connect an assistant**.
2. Choose a configuration below. Replace the sample UUID and both absolute paths. In PowerShell, run `(Get-Command node.exe).Source` and `(Resolve-Path .\adapter.mjs).Path` from this folder to find them. JSON accepts forward slashes in Windows paths.
3. Use Raven's production port. Omit `RAVEN_PORT` for the default 43771. Only decimal ports from 1 to 65535 are accepted. Keep a separate entry and process for each company. Changing companies in the Raven window leaves the adapter on its configured company.
4. If local access control is enabled, pass the **raw** key through the client's protected environment or secret input as `RAVEN_ACCESS_KEY`. The adapter adds the Bearer prefix. Leave the variable unset otherwise. Keep keys out of chat, command arguments, shared config and version control.
5. Restart the client or reload its MCP configuration. Verify that it discovers eight tools. Ask for the company UUID and revision using `aara_summary` and check the UUID before relying on any figures. If you want the companion guidance, load [SKILL.md](SKILL.md) through your client's skill loader separately.

### Clients using mcpServers

Merge the `raven` entry into your existing [local MCP configuration](https://modelcontextprotocol.io/docs/develop/connect-local-servers). This example assumes that any required key is passed separately to the child process.

```json
{
  "mcpServers": {
    "raven": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": ["C:/BahiDesk/apps/web/accounting/assistant/adapter.mjs"],
      "env": {
        "AARA_COMPANY_ID": "00000000-0000-4000-8000-000000000001",
        "RAVEN_PORT": "43771"
      }
    }
  }
}
```

### VS Code with local access control

Use a [masked input in your user MCP configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) to supply the key without including it in the file.

```json
{
  "inputs": [
    {
      "id": "raven-key",
      "type": "promptString",
      "description": "Raven access key",
      "password": true
    }
  ],
  "servers": {
    "raven": {
      "type": "stdio",
      "command": "C:/Program Files/nodejs/node.exe",
      "args": ["C:/BahiDesk/apps/web/accounting/assistant/adapter.mjs"],
      "env": {
        "AARA_COMPANY_ID": "00000000-0000-4000-8000-000000000001",
        "RAVEN_PORT": "43771",
        "RAVEN_ACCESS_KEY": "${input:raven-key}"
      }
    }
  }
}
```

## Try a report

| Ask your assistant                                   | Tool                | Example arguments                                    |
| ---------------------------------------------------- | ------------------- | ---------------------------------------------------- |
| How much remains open on issued sales and purchases? | `aara_summary`      | `{}`                                                 |
| Show the ten earliest unpaid sales.                  | `aara_outstanding`  | `{"kind":"sale","limit":10}`                         |
| Which customer advances still have money available?  | `aara_advances`     | `{"kind":"sale","availableOnly":true}`               |
| Show the ledger for this verified party ID.          | `aara_party_ledger` | `{"partyId":"00000000-0000-4000-8000-000000000002"}` |
| Which items are at or below reorder level?           | `aara_stock`        | `{"lowOnly":true}`                                   |
| Show the five latest posted expense vouchers.        | `aara_vouchers`     | `{"kind":"expense","status":"posted","limit":5}`     |
| Which quotations have expired?                       | `aara_quotations`   | `{"status":"expired"}`                               |
| Show the Day Book and closing balances for April.    | `aara_day_book`     | `{"from":"2026-04-01","to":"2026-04-30"}`            |

All lists return the matching `count`, one page of `rows` and `nextOffset`. Pass a non-null `nextOffset` as `offset` with the same filters to continue. The default page size is 20, the maximum is 50. Check `companyId` and `revision` across pages, and `asOf` for quotation expiry. Money is in integer INR paise. Stock uses whole quantities in each item's own unit.

In `aara_vouchers` and `aara_day_book`, a line's `account` is a built-in label such as `Bank` or a custom account's UUID. The same UUID identifies that account in both reports, including reversals and entries for archived accounts. Raven replaces custom names with IDs before sending the snapshot. Custom account names and groups stay private.

### Reading advances

`aara_advances` returns one row per advance, newest first. Filter by `partyId` or `kind` (`sale` for a customer receipt, `purchase` for a supplier payment). Set `availableOnly` to `true` to see only positive balances. The original `amount` and dated `events` include reversed history. Each application identifies its invoice, and each refund identifies Cash or Bank. Only posted events contribute to `applied` and `refunded`. The current `available` amount equals the original amount less those two totals, or zero for a reversed advance.

The summary's paid amount and each document's open balance already reflect applications. The party ledger shows applications and corrections on Receivables or Payables. Keep unused advances separate from invoice balances. Only funding and refunds affect Cash or Bank. In the Day Book, `advanceId` links to the advance, `advanceEventId` identifies an application or refund, and `reversesAdvanceId` identifies the original group for a correction.

### Reading the Day Book

Supply both dates in `YYYY-MM-DD` format. The range includes both dates. For a single day, use the same date twice. Each row is one complete journal entry with its `groupId`, date, account lines, debits, credits and running `cash` and `bank` balances after the entry. Entries on the same date keep posting order. Voids and reversals appear separately from the original entries. To identify the source or status of an entry, check its event ID in Raven’s Day Book.

Each page repeats the full period's `totals` and `balances`. Count these once. `totals.imbalances` counts entries whose debit and credit differ. For Cash and Bank, `opening` carries forward earlier postings even on a day with no entries. `adjustments` covers opening balance vouchers in the period. Closing equals opening plus adjustments plus inflow minus outflow. Day Book money fields are signed integer strings in INR paise, so even large totals stay exact. For example, `"-1250"` represents −₹12.50.

## Privacy and troubleshooting

Each call fetches a limited company report snapshot into memory from `http://127.0.0.1:<port>/api/assistant?companyId=<UUID>` with `X-Aara: 1` and optional bearer authorization. The adapter checks the returned company, follows no redirects and makes no writes or provider calls. Only point it at a trusted Raven process. Another process listening on the configured port could receive the key. With local access enabled, the key permits read-only reports for just the selected company. Create or revoke the key in Settings. A replacement key immediately invalidates the previous one.

Reports expose validated UUIDs, dates, fixed categories, flags and numbers. Names, SKUs, unit labels, document numbers, contact details, notes, references and images stay out of reports. There is no name search. Client logs and AI providers may still receive sensitive financial data and IDs.

If discovery fails, check the Node version, paths, company ID and port. If reports fail, verify that Raven is running, the port matches, the client passes any required key and the requested IDs belong to the company. Each read has a five-second timeout and a 16 MiB cap on the report snapshot. Smaller pages only reduce output size.

Run `node --test adapter.test.mjs` here for offline tests with an in-memory Raven ledger, synthetic data, injected HTTP responses and stdio discovery. The adapter accepts one JSON-RPC message per line, up to 65,536 UTF-16 code units. It handles initialization, ping, tool discovery and calls serially. It has no batch, cancellation, resource or prompt support.
