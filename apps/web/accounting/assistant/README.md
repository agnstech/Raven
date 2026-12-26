# Raven read-only MCP adapter

Requires Node 24+ (tested on 24.22.3) and the trusted local Raven production server. No package installation, registration or settings changes are included. This is a small newline-delimited JSON-RPC stdio implementation supporting initialization, ping, tools/list and tools/call. It processes requests serially and has no batch, cancellation, resource or prompt support.

## Setup

1. Start Raven separately and select the intended company. Check the company name in the sidebar, then copy its ID under **Settings → Connect an assistant**.
2. For a stdio client, use the absolute Node executable as the command and the absolute path to adapter.mjs as its only argument. Set AARA_COMPANY_ID in that child process's environment to the lowercase company UUID. Use a separate process per company. Missing or malformed IDs stop startup. The adapter verifies the returned company on every tool call. Changing the UI selection does not switch an existing process.
3. Make SKILL.md available to the intended assistant through its skill loader separately. The adapter does not install a skill or start a model.

From this directory, run the offline tests with

```powershell
node.exe --test adapter.test.mjs
```

For a manual discovery check, substitute the verified UUID below. This example only lists tools and restores the prior shell variable.

```powershell
$previous = $env:AARA_COMPANY_ID
try {
  $env:AARA_COMPANY_ID = '<company UUID>'
  '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node.exe .\adapter.mjs
} finally {
  $env:AARA_COMPANY_ID = $previous
}
```

## Scope and limits

Each report uses a fresh GET to http://127.0.0.1:43771/api/books?companyId=<UUID> with the X-Aara header set to 1. No redirects, writes, credentials, provider calls or persistent cache. The process receives the full private snapshot in memory. Loopback and company matching assume a trusted local server and do not authenticate it. Tool results contain sensitive financial data and IDs that a connected client may log or forward to a model.

Only UUIDs, dates, fixed categories and numeric data leave the reporting code. No names, free text, contact details, tax IDs, addresses, payment instructions, QR codes or images. No name search. Obtain party IDs from outstanding rows or the local app. The server is responsible for ledger integrity.

Requests are limited to 65,536 UTF-16 code units per line (larger lines terminate the process). Books reads have a five-second timeout and a 16 MiB cap including embedded images. Pagination limits output only. Reports reject unsafe monetary totals. Tests use synthetic records, injected HTTP responses and a stdio subprocess. They require no live server or provider.
