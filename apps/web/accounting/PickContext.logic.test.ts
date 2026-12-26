// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { listenForPick, pageSelection } from "./PickContext";

const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;

beforeEach(() => {
  document.body.innerHTML = `
    <header>Other company</header>
    <main class="book-pane">
      <button class="metric">Collected <strong>₹80</strong></button>
      <table>
        <thead><tr><th>Invoice</th><th>Payment</th></tr></thead>
        <tbody>
          <tr>
            <td><button>INV-42</button></td>
            <td>
              <span hidden>hidden</span><span aria-hidden="true">icon</span>
              <span data-private>private</span>
              <input value="secret"><textarea>private notes</textarea>
              <select><option>private choice</option></select>
              <span data-covered>clipped</span><span>Received ₹500</span>
            </td>
          </tr>
          <tr><td>INV-43</td><td>Paid ₹700</td></tr>
        </tbody>
      </table>
      <p>${"a".repeat(400)}</p>
    </main>`;

  // jsdom has no layout. Simulate displayed text and one covered run.
  const box = new DOMRect(12, 70, 45, 16);
  let hit: Element | null;
  Element.prototype.checkVisibility = () => true;
  Range.prototype.getClientRects = function () {
    hit = this.startContainer.parentElement;
    return [box] as unknown as DOMRectList;
  };
  Range.prototype.getBoundingClientRect = () => box;
  document.elementFromPoint = () => (hit?.hasAttribute("data-covered") ? null : hit);
});

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

it("blocks normal payment actions while picking and includes only the visible labelled row", () => {
  const action = vi.fn();
  const picked = vi.fn();
  const button = find("td button");
  button.onclick = action;
  const dispose = listenForPick(find("main"), picked, vi.fn(), vi.fn());
  try {
    button.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(find("[data-pick-target]")).toBe(button.closest("tr"));
    button.click();
    expect(action).not.toHaveBeenCalled();
    expect(picked).toHaveBeenCalledExactlyOnceWith("Invoice INV-42 · Payment Received ₹500");
  } finally {
    dispose();
  }
  expect(find("[data-pick-target]")).toBeNull();
  button.click();
  expect(action).toHaveBeenCalledOnce();
});

it("keeps highlights inside one visible block and takes only the selected characters", () => {
  function highlight(node: Node, start: number, end: number) {
    document.getSelection()!.setBaseAndExtent(node, start, node, end);
    return pageSelection(find("main"))?.text;
  }
  expect(highlight(find("header").firstChild!, 0, 5)).toBeUndefined();
  expect(highlight(find("main"), 0, 3)).toBeUndefined();
  expect(highlight(find("tbody"), 0, 2)).toBeUndefined();
  expect(highlight(find("[data-private]").firstChild!, 0, 3)).toBeUndefined();
  expect(highlight(find("td span:last-child").firstChild!, 9, 13)).toBe("₹500");
  expect(highlight(find("p").firstChild!, 0, 400)).toBe("a".repeat(319) + "…");
});

it("lets keyboard users select a card or cancel without activating the underlying button", () => {
  const picked = vi.fn();
  const dispose = listenForPick(find("main"), picked, vi.fn(), vi.fn());
  const key = (key: string) =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
  try {
    expect(key("ArrowDown")).toBe(false);
    expect(key("Enter")).toBe(false);
    expect(picked).toHaveBeenCalledExactlyOnceWith("Collected ₹80");
    expect(key("Escape")).toBe(false);
    expect(picked).toHaveBeenLastCalledWith();
  } finally {
    dispose();
  }
});
