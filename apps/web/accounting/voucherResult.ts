import type { AuditEvent, Books, Posting } from "./books.ts";
import type { Voucher } from "./vouchers.ts";

export interface VoucherResult {
  kind: "voucher-v1";
  companyId: string;
  companies: Books["companies"];
  revision: number;
  voucher: Voucher;
  postings: Posting[];
  event: AuditEvent;
}

export function mergeVoucher(books: Books, result: VoucherResult): Books {
  const { companyId, companies, revision, voucher, postings, event } = result;
  const reverse = event.action === "reverseVoucher";
  if (
    books.company?.id !== companyId ||
    revision !== books.revision + 1 ||
    event.revision !== revision ||
    event.target !== voucher.id ||
    (!reverse && event.action !== "postVoucher") ||
    reverse !== !!voucher.reversed ||
    postings.length !== voucher.lines.length ||
    postings.some((line) => line.voucherId !== voucher.id)
  )
    throw new Error("The voucher response does not match these books. Refresh before retrying.");
  const index = books.vouchers.findIndex((v) => v.id === voucher.id);
  const exists = index >= 0;
  if (reverse !== exists || books.vouchers[index]?.reversed)
    throw new Error("The voucher history changed. Refresh before retrying.");
  return {
    ...books,
    companies,
    revision,
    audit: books.audit.concat(event),
    vouchers: reverse ? books.vouchers.with(index, voucher) : books.vouchers.concat(voucher),
    postings: books.postings.concat(postings),
  };
}
