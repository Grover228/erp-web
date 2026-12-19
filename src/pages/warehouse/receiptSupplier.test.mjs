import assert from "node:assert/strict";
import test from "node:test";
import { makeReceiptSupplierPatch } from "./receiptSupplier.ts";

test("unrelated edits preserve the existing supplier snapshot and link", () => {
  assert.deepEqual(makeReceiptSupplierPatch({ mode: "unchanged" }, "order"), {});
  assert.deepEqual(makeReceiptSupplierPatch({ mode: "unchanged" }, null), {});
});
test("linked draft copies only the exact source order's supplier snapshot", () => {
  const source = { supplier_id: "supplier", supplier_name: "Saved label" };
  assert.deepEqual(makeReceiptSupplierPatch({ mode: "order" }, "order", source), source);
  assert.throws(() => makeReceiptSupplierPatch({ mode: "order" }, "order"));
  assert.throws(() => makeReceiptSupplierPatch({ mode: "counterparty", id: "other", name: "Other" }, "order", source));
  assert.throws(() => makeReceiptSupplierPatch({ mode: "manual", name: "Other" }, "order", source));
});
test("manual name is optional and never retains an unrelated supplier id", () => {
  assert.deepEqual(makeReceiptSupplierPatch({ mode: "manual", name: " Text " }, null), { supplier_id: null, supplier_name: "Text" });
  assert.deepEqual(makeReceiptSupplierPatch({ mode: "manual", name: " " }, null), { supplier_id: null, supplier_name: null });
});
test("picker saves id and canonical current name together; wrong id fails", () => {
  const choice = { mode: "counterparty", id: "vendor", name: "Stale label" };
  assert.deepEqual(makeReceiptSupplierPatch(choice, null, undefined, { id: "vendor", name: "Current label" }),
    { supplier_id: "vendor", supplier_name: "Current label" });
  assert.throws(() => makeReceiptSupplierPatch(choice, null, undefined, { id: "wrong", name: "Wrong" }));
});
