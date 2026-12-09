import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { runAgent } from "./agent.js";
import { SYSTEM, TOOLS } from "./coding.js";
import { lead } from "./phases.js";

type RequestBody = {
  model: string;
  messages: Array<Record<string, unknown>>;
  tools: Array<{ function: { name: string } }>;
};

test("Ollama runs tools and phases with shared budgets and usage validation", async () => {
  let scenario: "normal" | "missing" | "missing-output" | "budget" = "normal";
  let requests: RequestBody[] = [];
  const toolCall = (name: string, args: object) => ({ function: { name, arguments: args } });
  const server = createServer(async (request, response) => {
    assert.equal(request.url, "/api/chat");
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    const count = requests.length;
    let calls: ReturnType<typeof toolCall>[] = [];
    let content = "";
    if (count === 1) {
      calls = [toolCall("run_phase", { brief: "Inspect package.json" })];
    } else if (scenario === "normal" && count === 2) {
      calls = [
        toolCall("read_file", { path: "package.json" }),
        toolCall("bash", { command: "printf 'not allowed'" }),
      ];
    } else if (scenario === "normal" && count === 3) {
      content = "Phase note.";
    } else if (scenario === "normal" && count === 4) {
      content = "Lead answer.";
    } else if (scenario === "budget" && count === 2) {
      calls = [toolCall("read_file", { path: "package.json" })];
    }

    response.writeHead(200, { "content-type": "application/x-ndjson" });
    response.end(`${JSON.stringify({
      model: "test-model",
      created_at: "2026-01-01T00:00:00Z",
      message: { role: "assistant", content, ...(calls.length ? { tool_calls: calls } : {}) },
      done: true,
      done_reason: "stop",
      ...(scenario === "missing" && count === 2 ? {} : {
        prompt_eval_count: scenario === "budget" && count === 1 ? 299_999 : 1,
        ...(scenario === "missing-output" && count === 2 ? {} : { eval_count: 0 }),
      }),
    })}\n`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const names = [
    "AZURE_HARNESS_PROVIDER", "OLLAMA_URL", "OLLAMA_MODEL",
    "AZURE_OPENAI_API_KEY", "AZURE_OPENAI_API_VERSION", "LANGSMITH_TRACING",
  ] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    process.env.AZURE_HARNESS_PROVIDER = "ollama";
    process.env.OLLAMA_URL = `http://127.0.0.1:${address.port}`;
    process.env.OLLAMA_MODEL = "test-model";
    delete process.env.AZURE_OPENAI_API_KEY;
    delete process.env.AZURE_OPENAI_API_VERSION;
    process.env.LANGSMITH_TRACING = "false";

    const messages: BaseMessage[] = [new HumanMessage("Private lead context")];
    const logs: string[] = [];
    let confirmations = 0;
    const answer = await runAgent(messages, lead(SYSTEM, TOOLS, (line) => logs.push(line), async () => {
      confirmations++;
      return false;
    }));
    assert.equal(answer, "Lead answer.");
    assert.equal(confirmations, 1);
    assert.equal(requests.length, 4);
    assert.ok(requests.every((request) => request.model === "test-model"));
    assert.ok(requests[0].tools.some((item) => item.function.name === "run_phase"));
    assert.ok(!requests[1].tools.some((item) => item.function.name === "run_phase"));
    assert.deepEqual(requests[1].messages.slice(1).map((message) => message.content), ["Inspect package.json"]);
    assert.ok(!JSON.stringify(requests[1].messages).includes("Private lead context"));
    const childResults = requests[2].messages.filter((message) => message.role === "tool");
    assert.equal(childResults.length, 2);
    assert.match(String(childResults[0].content), /"name": "harness-workshop"/);
    assert.match(String(childResults[1].content), /person said no/);
    assert.ok(requests[3].messages.some((message) => message.role === "tool" && message.content === "Phase note."));
    assert.ok(logs.some((line) => line.includes("  │ ") && line.includes("prompt tokens")));

    for (const invalid of ["missing", "missing-output"] as const) {
      scenario = invalid;
      requests = [];
      await assert.rejects(
        runAgent([new HumanMessage("Run a phase")], lead(SYSTEM, TOOLS, () => {})),
        /missing valid token usage/,
      );
      assert.equal(requests.length, 2);
    }

    scenario = "budget";
    requests = [];
    const stopped = await runAgent([new HumanMessage("Run a phase")], lead(SYSTEM, TOOLS, () => {}));
    assert.equal(requests.length, 2);
    assert.match(stopped, /stopped at the cap/);
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    server.close();
    await once(server, "close");
  }
});
