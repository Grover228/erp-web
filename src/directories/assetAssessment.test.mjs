import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAssetAssessment } from "./assetAssessment.mjs";

test("does not invent a price or date for unvalued assets", () => {
  assert.deepEqual(parseAssetAssessment({ value: "", date: "", note: "" }), {
    assessed_resale_value: null, assessment_date: null, assessment_note: null,
  });
});

test("keeps zero, decimal comma and a dated basis as a separate estimate", () => {
  assert.deepEqual(parseAssetAssessment({ value: " 0 ", date: "2026-12-19", note: " не подлежит ремонту " }), {
    assessed_resale_value: 0, assessment_date: "2026-12-19", assessment_note: "не подлежит ремонту",
  });
  assert.equal(parseAssetAssessment({ value: "8500,75", date: "2026-12-19", note: "" }).assessed_resale_value, 8500.75);
});

test("rejects unpaired dates, impossible dates, negative or invalid amounts and long notes", () => {
  for (const data of [
    { value: "100", date: "" },
    { value: "", date: "2026-12-19" },
    { value: "", date: "", note: "состояние" },
    { value: "1", date: "2026-02-31" },
    { value: "1", date: "0000-01-01" },
    { value: "-1", date: "2026-12-19" },
    { value: "15.555", date: "2026-12-19" },
    { value: "1000000000000", date: "2026-12-19" },
    { value: "Infinity", date: "2026-12-19" },
    { value: "42", date: "2026-12-19", note: "я".repeat(301) },
  ]) assert.throws(() => parseAssetAssessment({ note: "", ...data }));
});
