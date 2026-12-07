import assert from "node:assert/strict";
import { test } from "node:test";
import { runTool, tools } from "./tools.js";

test("read_file tool reads a project-relative text file", async () => {
  assert.deepEqual(tools.map((item) => item.name), ["read_file"]);
  const content = await runTool("read_file", { path: "package.json" });
  assert.match(content, /"name": "harness-workshop"/);
});

test("unknown tool names fail explicitly", async () => {
  await assert.rejects(runTool("unknown_tool", {}), /No tool called unknown_tool/);
});

test("read_file rejects a missing path", async () => {
  await assert.rejects(runTool("read_file", {}), /read_file requires a string path/);
});
