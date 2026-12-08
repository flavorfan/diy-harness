import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { TOOLS } from "./coding.js";
import { runTool } from "./tools.js";

const approve = async () => true;

test("coding tools read, list, write and edit files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harness-tools-"));
  try {
    const path = join(dir, "example.txt");
    const nested = join(dir, "nested");
    await mkdir(nested);
    await writeFile(join(nested, "child.txt"), "child");
    await mkdir(join(dir, "node_modules"));
    await writeFile(join(dir, "node_modules", "ignored.txt"), "ignored");

    assert.equal(await runTool(TOOLS, "write_file", { path, content: "hello world" }, approve), `wrote ${path}`);
    assert.equal(await runTool(TOOLS, "read_file", { path }), "hello world");
    const listing = await runTool(TOOLS, "list_files", { path: dir });
    assert.ok(listing.split("\n").includes(join("nested", "child.txt")));
    assert.doesNotMatch(listing, /node_modules/);
    assert.equal(await runTool(TOOLS, "edit_file", { path, old: "world", new: "there" }, approve), `edited ${path}`);
    assert.equal(await readFile(path, "utf8"), "hello there");

    for (const old of ["missing", "l"]) {
      await assert.rejects(runTool(TOOLS, "edit_file", { path, old, new: "x" }, approve), /old must appear exactly once/);
      assert.equal(await readFile(path, "utf8"), "hello there");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("bash returns command output and surfaces failures", async () => {
  assert.equal(await runTool(TOOLS, "bash", { command: "printf 'hello'" }, approve), "hello");
  await assert.rejects(runTool(TOOLS, "bash", { command: "exit 1" }, approve));
});

test("tool results are capped before being added to the conversation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harness-context-"));
  try {
    const path = join(dir, "large.txt");
    await writeFile(path, "x".repeat(12_001));
    const output = await runTool(TOOLS, "read_file", { path });
    assert.equal(
      output,
      `${"x".repeat(12_000)}\n[cut: 1 more characters. Ask for a smaller part.]`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("guard denies changes and does not prompt for read-only tools", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harness-gate-"));
  try {
    const path = join(dir, "example.txt");
    await writeFile(path, "original");
    let prompts = 0;
    const deny = async () => { prompts++; return false; };
    assert.equal(await runTool(TOOLS, "read_file", { path }, deny), "original");
    await runTool(TOOLS, "list_files", { path: dir }, deny);
    assert.equal(prompts, 0);
    for (const [name, args] of [
      ["write_file", { path, content: "changed" }],
      ["edit_file", { path, old: "original", new: "changed" }],
      ["bash", { command: "exit 0" }],
    ] as const) {
      await assert.rejects(runTool(TOOLS, name, args, deny), /person said no/);
    }
    assert.equal(prompts, 3);
    assert.equal(await readFile(path, "utf8"), "original");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("registry rejects unknown tools and invalid parameters", async () => {
  await assert.rejects(runTool(TOOLS, "unknown_tool", {}), /No tool called unknown_tool/);
  await assert.rejects(runTool(TOOLS, "write_file", { path: "example.txt" }));
  await assert.rejects(runTool(TOOLS, "read_file", { path: 42 }));
});
