import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { HumanMessage, isToolMessage, type BaseMessage } from "@langchain/core/messages";
import { runAgent } from "./agent.js";
import { SYSTEM, TOOLS } from "./coding.js";
import { lead } from "./phases.js";

type RequestBody = {
  messages: Array<Record<string, unknown>>;
  tools: Array<{ function: { name: string } }>;
};

test("phases isolate history, retain guardrails, and share the task budget", async () => {
  let scenario: "normal" | "empty" | "steps" | "tokens" | "exhausted" | "missing-usage" = "normal";
  let requests: RequestBody[] = [];
  const toolCall = (id: string, name: string, args: object) => ({
    id, type: "function", function: { name, arguments: JSON.stringify(args) },
  });
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    const count = requests.length;
    let calls: ReturnType<typeof toolCall>[] = [];
    let content: string | null = null;
    if (count === 1) {
      calls = [toolCall("phase-1", "run_phase", { brief: "Inspect package.json" })];
      if (scenario === "exhausted")
        calls.push(toolCall("phase-2", "run_phase", { brief: "Another phase" }));
    } else if (scenario === "normal" && count === 2) {
      calls = [
        toolCall("read", "read_file", { path: "package.json" }),
        toolCall("shell", "bash", { command: "printf 'not allowed'" }),
      ];
    } else if ((scenario === "steps" || scenario === "tokens") && count > 1) {
      calls = [toolCall(`read-${count}`, "read_file", { path: "package.json" })];
    } else if (scenario === "normal" && count === 3) {
      content = "Phase note: package inspected.";
    } else if (scenario === "normal" && count === 4) {
      content = "Lead answer.";
    } else if (scenario === "empty" && count === 3) {
      content = "Lead answer.";
    }

    const tokens = scenario === "exhausted" ? 300_000
      : scenario === "tokens" && count === 1 ? 299_999 : 1;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      id: `test-${count}`,
      object: "chat.completion",
      created: 0,
      model: "test-model",
      ...(scenario === "missing-usage" && count === 2 ? {} : {
        usage: { prompt_tokens: tokens, completion_tokens: 0, total_tokens: tokens },
      }),
      choices: [{
        index: 0,
        message: { role: "assistant", content, ...(calls.length ? { tool_calls: calls } : {}) },
        finish_reason: calls.length ? "tool_calls" : "stop",
      }],
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const names = ["AZURE_OPENAI_API_KEY", "AZURE_OPENAI_API_VERSION", "AZURE_OPENAI_API_DEPLOYMENT_NAME", "AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_BASE_PATH", "AZURE_HARNESS_PROVIDER", "LANGSMITH_TRACING"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    process.env.AZURE_OPENAI_API_KEY = "test-key";
    process.env.AZURE_OPENAI_API_VERSION = "2024-02-01";
    process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME = "test-deployment";
    process.env.AZURE_OPENAI_ENDPOINT = `http://127.0.0.1:${address.port}`;
    delete process.env.AZURE_OPENAI_BASE_PATH;
    delete process.env.AZURE_HARNESS_PROVIDER;
    process.env.LANGSMITH_TRACING = "false";

    const logs: string[] = [];
    let confirmations = 0;
    const messages: BaseMessage[] = [new HumanMessage("Private lead context")];
    const result = await runAgent(messages, lead(SYSTEM, TOOLS, (line) => logs.push(line), async () => {
      confirmations++;
      return false;
    }));
    assert.equal(result, "Lead answer.");
    assert.equal(confirmations, 1);
    assert.equal(requests.length, 4);
    assert.ok(requests[0].tools.some((item) => item.function.name === "run_phase"));
    assert.ok(!requests[1].tools.some((item) => item.function.name === "run_phase"));
    assert.match(String(requests[1].messages[0].content), /at most five lines/);
    assert.deepEqual(requests[1].messages.slice(1).map((message) => message.content), ["Inspect package.json"]);
    assert.ok(!JSON.stringify(requests[1].messages).includes("Private lead context"));
    const phaseResults = requests[2].messages.filter((message) => message.role === "tool");
    assert.deepEqual(phaseResults.map((item) => item.tool_call_id), ["read", "shell"]);
    assert.match(String(phaseResults[0].content), /"name": "harness-workshop"/);
    assert.match(String(phaseResults[1].content), /person said no/);
    const leadResults = requests[3].messages.filter((message) => message.role === "tool");
    assert.deepEqual(leadResults.map((item) => item.tool_call_id), ["phase-1"]);
    assert.equal(leadResults[0].content, "Phase note: package inspected.");
    assert.ok(!JSON.stringify(requests[3].messages).includes("person said no"));
    assert.ok(logs.some((line) => line.includes("  │ ") && line.includes("Phase note")));
    assert.ok(logs.some((line) => line.includes("  │ ") && line.includes("prompt tokens")));

    scenario = "empty";
    requests = [];
    const emptyMessages: BaseMessage[] = [new HumanMessage("Run a phase")];
    await runAgent(emptyMessages, lead(SYSTEM, TOOLS, () => {}));
    assert.equal(requests.length, 3);
    assert.ok(isToolMessage(emptyMessages[2]));
    assert.equal(emptyMessages[2].content, "The phase ended without a note.");

    scenario = "missing-usage";
    requests = [];
    await assert.rejects(
      runAgent([new HumanMessage("Run a phase")], lead(SYSTEM, TOOLS, () => {})),
      /missing valid token usage/,
    );
    assert.equal(requests.length, 2);

    for (const [next, expected] of [["steps", 25], ["tokens", 2], ["exhausted", 1]] as const) {
      scenario = next;
      requests = [];
      const history: BaseMessage[] = [new HumanMessage("Run a phase")];
      const output = await runAgent(history, lead(SYSTEM, TOOLS, () => {}));
      assert.equal(requests.length, expected, next);
      assert.match(output, /stopped at the cap/);
      const results = history.filter(isToolMessage);
      assert.equal(results.length, next === "exhausted" ? 2 : 1);
      for (const result of results) assert.match(String(result.content), /stopped at the cap/);
    }
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    server.close();
    await once(server, "close");
  }
});
