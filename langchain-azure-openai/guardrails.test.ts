import assert from "node:assert/strict";
import { test } from "node:test";
import { budget } from "./guardrails.js";

test("budget stops at 25 model calls and resets per task", () => {
  const used = budget();
  for (let i = 0; i < 24; i++) used.count(1);
  assert.equal(used.spent(), false);
  used.count(1);
  assert.equal(used.spent(), true);
  assert.equal(String(used), "25 steps and 25 tokens");
  assert.equal(budget().spent(), false);
});

test("budget stops at 300,000 total tokens", () => {
  const used = budget();
  used.count(299_999);
  assert.equal(used.spent(), false);
  used.count(1);
  assert.equal(used.spent(), true);
});
