import { useState, type FormEvent } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Modal } from "./Common";
import { ControlSelect } from "./ControlSelect";
import type { Party, ScreenProps } from "./books";
import { decimal, rateText } from "./inventory";

export function SalesTerms({
  party,
  p,
  close,
}: {
  party: Party;
  p: ScreenProps;
  close: () => void;
}) {
  const terms = party.salesTerms;
  const [rates, setRates] = useState(() =>
    (terms?.prices ?? []).map((price) => ({ ...price, rate: rateText(price.rate) })),
  );
  const [error, fail] = useState("");
  const items = p.books.stockItems ?? [];
  const byId = new Map(items.map((item) => [item.id, item]));
  const used = new Set(rates.map((price) => price.itemId));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credit = String(form.get("credit")).trim();
    const discount = String(form.get("discount")).trim();
    const prices = rates.map((row) => ({ ...row, rate: decimal(row.rate.trim()) }));
    if (
      [credit, discount].some((raw) => raw && !Number.isSafeInteger(decimal(raw))) ||
      prices.some((row) => !Number.isSafeInteger(row.rate))
    )
      return fail("Use non-negative numbers with up to two decimal places.");
    if (discount && decimal(discount) > 10000) return fail("Discount cannot exceed 100%.");
    try {
      const { id, ...details } = party;
      await p.save({
        type: "saveParty",
        id,
        party: {
          ...details,
          salesTerms: {
            prices,
            ...(credit && { creditLimit: decimal(credit) }),
            ...(discount && { discountBps: decimal(discount) }),
          },
        },
      });
      close();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not save sales terms.");
    }
  }
  return (
    <Modal title="Customer pricing and credit" close={close}>
      <form onSubmit={submit} className="grid gap-4">
        <strong>{party.name}</strong>
        <div className="grid grid-cols-2 gap-3">
          <label>
            Credit limit (₹)
            <Input
              name="credit"
              inputMode="decimal"
              placeholder="No limit"
              defaultValue={terms?.creditLimit === undefined ? "" : rateText(terms.creditLimit)}
            />
          </label>
          <label>
            Stock discount (%)
            <Input
              name="discount"
              inputMode="decimal"
              placeholder="None"
              defaultValue={terms?.discountBps === undefined ? "" : rateText(terms.discountBps)}
            />
          </label>
        </div>
        <p className="text-sm text-muted-foreground">
          New sales lines use the discounted list rate before GST. A special rate replaces the
          discount. Credit warnings allow you to continue.
        </p>
        <label>
          Special rates
          <ControlSelect
            value=""
            disabled={rates.length >= 500}
            onChange={(event) => {
              const item = byId.get(event.target.value);
              if (item)
                setRates([
                  ...rates,
                  { itemId: item.id, unit: item.unit, rate: rateText(item.rate) },
                ]);
            }}
          >
            <option value="">Choose a stock item</option>
            {items
              .filter((item) => !used.has(item.id))
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.sku} · {item.name}
                </option>
              ))}
          </ControlSelect>
        </label>
        <div className="grid max-h-[30dvh] gap-2 overflow-auto">
          {rates.map((row) => {
            const item = byId.get(row.itemId);
            return (
              <div key={row.itemId} className="flex items-end gap-2">
                <label className="min-w-0 flex-1">
                  {item?.unit === row.unit
                    ? item.sku + " · ₹ / " + row.unit
                    : "Unit changed or missing · remove and reselect"}
                  <Input
                    required
                    inputMode="decimal"
                    value={row.rate}
                    onChange={(event) =>
                      setRates(
                        rates.map((x) => (x === row ? { ...x, rate: event.target.value } : x)),
                      )
                    }
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRates(rates.filter((x) => x !== row))}
                >
                  Remove
                </Button>
              </div>
            );
          })}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={p.busy}>
            Save terms
          </Button>
        </div>
      </form>
    </Modal>
  );
}
