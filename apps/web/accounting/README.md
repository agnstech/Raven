# Aara accounting demo

This browser entry shares the T3 Code web client's controls, responsive layout hooks and resizable panels. It runs independently of the coding agent server. The existing T3 Code entry points are unchanged.

## Try it

Open the built `index.html` directly in a browser. Select a day on the cash chart to inspect its payments. Choose **Draft reminders**, select a customer, then edit and copy the message. **Ctrl K** searches the displayed month.

The sample company has fictional data for November and December 2026. November and December are separate snapshots. The cash chart includes settled payments only. Date labels for overdue invoices show their due dates.

Chat matches preset topics locally. The file picker previews documents in the browser. No model, accounting system, bank or email service is connected. Refreshing clears attachments, edits and conversations. The browser remembers the panel width.

## Run from source

Use the repository's pinned Node version and Vite+ from the repository root.

```sh
vp i --frozen-lockfile --filter @t3tools/web... --filter @t3tools/monorepo
vp run dev:accounting
```

To produce the portable file, run `vp run build:accounting`. The build embeds the JavaScript, styles and font in `apps/web/dist/accounting/index.html`. Copy that file anywhere to try the demo offline.
