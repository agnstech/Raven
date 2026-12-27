import { useState } from "react";
import { BookOpen } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Modal } from "./Common";
export function MigrationHelp() {
  const [open, setOpen] = useState(false);
  return (
    <>
      {" "}
      <Button type="button" variant="ghost-muted" size="sm" onClick={() => setOpen(true)}>
        <BookOpen size={14} />
        TallyPrime &amp; BUSY migration guide
      </Button>
      {open && (
        <Modal wide title="Moving from TallyPrime or BUSY?" close={() => setOpen(false)}>
          <div className="text-[13px] leading-5">
            <ol className="mt-2 list-decimal space-y-2 pl-5">
              <li>
                Choose a start date. Back up both sets of books and try a small batch in a separate
                test company first. Keep the original exports.
              </li>
              <li>
                <a
                  className="underline"
                  href="https://help.tallysolutions.com/tally-prime/data-exchange-tally-prime/export-data-in-tally/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  TallyPrime export guide
                </a>{" "}
                Open a party report, press Ctrl+E and choose Excel.
                <br />
                <a
                  className="underline"
                  href="https://busy.in/faqs/data-conversion/master-import-export/3/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  BUSY export guide
                </a>{" "}
                Administration → Masters → Account → List → Screen → Standard. Select party groups,
                then Alt+E → CSV.
              </li>
              <li>
                Save two UTF-8 CSV files with one header each. Remove report titles, subtotals and
                blank columns. Use commas, semicolons or tabs. Keep phone numbers and GSTINs as
                text.
              </li>
              <li>
                For contacts (500 rows, 4 MB max), map Ledger or Account Name to Name and Group to
                Role. Sundry Debtors become customers and Sundry Creditors become suppliers. Check
                optional phone, email, GSTIN and address. Resolve duplicate names and GSTINs in
                preview.
              </li>
              <li>
                For openings (500 rows, 1 MiB max), use the closing trial balance from the day
                before your start date. Match existing account names under Account. Put unsigned
                rupees in Debit for assets or Credit for liabilities and capital. Omit zero rows.
                Post on the start date.
              </li>
              <li>
                Compare contact counts, individual ledger balances and debit and credit totals with
                the source. Investigate any unexpected Opening equity in General ledger → Trial
                balance before repeating in the intended company.
              </li>
            </ol>
            <p className="mt-2">
              For BUSY or Tally stock and unpaid documents, use the separate templates in Opening
              balances. Exclude these dues from general openings. Historical vouchers stay in the
              source. Contacts do not create ledger accounts. Keep the old books for history.
            </p>
          </div>
        </Modal>
      )}
    </>
  );
}
