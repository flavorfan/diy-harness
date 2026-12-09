import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { runAgent, type Agent } from "./agent.js";
import { SYSTEM, TOOLS } from "./coding.js";
import { budget } from "./guardrails.js";

function agent(log: Agent["log"]): Agent {
  return { system: SYSTEM, tools: TOOLS, log, budget: budget() };
}

test("agent enforces per-task budgets and rejects missing token usage", async () => {
  let callCount = 0;
  let tokens: number | undefined = 1;
  let cachedTokens = 0;
  let finishReason = "tool_calls";
  const server = createServer((request, response) => {
    request.resume();
    callCount++;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      id: `test-${callCount}`,
      object: "chat.completion",
      created: 0,
      model: "test-model",
      ...(tokens === undefined ? {} : {
        usage: {
          prompt_tokens: tokens,
          completion_tokens: 0,
          total_tokens: tokens,
          prompt_tokens_details: { cached_tokens: cachedTokens },
        },
      }),
      choices: [{
        index: 0,
        message: finishReason === "tool_calls" ? {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: `call-${callCount}`,
            type: "function",
            function: { name: "read_file", arguments: JSON.stringify({ path: "package.json" }) },
          }],
        } : { role: "assistant", content: "Test response", refusal: finishReason === "refusal" ? "Declined" : null },
        finish_reason: finishReason,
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

    for (const [usage, expectedCalls] of [[1, 25], [300_000, 1]] as const) {
      callCount = 0;
      tokens = usage;
      const messages: BaseMessage[] = [new HumanMessage("Read package.json")];
      const logs: string[] = [];
      await runAgent(messages, agent((line) => logs.push(line)));
      assert.equal(callCount, expectedCalls);
      assert.equal(messages.length, 1 + expectedCalls * 2);
      assert.match(logs.at(-1) ?? "", /stopped after .*Say "go on" to continue/);
    }

    callCount = 0;
    tokens = undefined;
    const messages: BaseMessage[] = [new HumanMessage("Read package.json")];
    await assert.rejects(runAgent(messages, agent(() => {})), /missing valid token usage/);
    assert.equal(callCount, 1);
    assert.equal(messages.length, 1);

    tokens = 10;
    cachedTokens = 4;
    const usageLogs: string[] = [];
    finishReason = "stop";
    await runAgent([new HumanMessage("Hello")], agent((line) => usageLogs.push(line)));
    assert.ok(
      usageLogs.some((line) =>
        line.includes("10 prompt tokens (4 cached), 0 completion tokens"),
      ),
    );

    tokens = 1;
    cachedTokens = 0;
    for (const [reason, warning] of [["length", "cut off"], ["refusal", "declined"]] as const) {
      finishReason = reason;
      const logs: string[] = [];
      await runAgent([new HumanMessage("Hello")], agent((line) => logs.push(line)));
      assert.ok(logs.some((line) => line.includes(warning)));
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
