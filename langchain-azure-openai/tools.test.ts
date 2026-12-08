import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { TOOLS } from "./coding.js";
import { runTool } from "./tools.js";

test("coding tools read, list, write and edit files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harness-tools-"));
  try {
    const path = join(dir, "example.txt");
    const nested = join(dir, "nested");
    await mkdir(nested);
    await writeFile(join(nested, "child.txt"), "child");
    await mkdir(join(dir, "node_modules"));
    await writeFile(join(dir, "node_modules", "ignored.txt"), "ignored");

    assert.equal(await runTool(TOOLS, "write_file", { path, content: "hello world" }), `wrote ${path}`);
    assert.equal(await runTool(TOOLS, "read_file", { path }), "hello world");
    const listing = await runTool(TOOLS, "list_files", { path: dir });
    assert.ok(listing.split("\n").includes(join("nested", "child.txt")));
    assert.doesNotMatch(listing, /node_modules/);
    assert.equal(await runTool(TOOLS, "edit_file", { path, old: "world", new: "there" }), `edited ${path}`);
    assert.equal(await readFile(path, "utf8"), "hello there");

    for (const old of ["missing", "l"]) {
      await assert.rejects(runTool(TOOLS, "edit_file", { path, old, new: "x" }), /old must appear exactly once/);
      assert.equal(await readFile(path, "utf8"), "hello there");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("bash returns command output and surfaces failures", async () => {
  assert.equal(await runTool(TOOLS, "bash", { command: "printf 'hello'" }), "hello");
  await assert.rejects(runTool(TOOLS, "bash", { command: "exit 1" }));
});

test("registry rejects unknown tools and invalid parameters", async () => {
  await assert.rejects(runTool(TOOLS, "unknown_tool", {}), /No tool called unknown_tool/);
  await assert.rejects(runTool(TOOLS, "write_file", { path: "example.txt" }));
  await assert.rejects(runTool(TOOLS, "read_file", { path: 42 }));
});
