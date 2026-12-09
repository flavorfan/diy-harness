import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { HumanMessage, isToolMessage, type BaseMessage } from "@langchain/core/messages";
import { runAgent } from "./agent.js";
import { SYSTEM, TOOLS } from "./coding.js";
import { budget } from "./guardrails.js";

test("agent executes a requested tool and sends its result back to the model", async () => {
  const requests: Array<{ messages: Array<Record<string, unknown>>; tools: Array<{ function: { name: string } }> }> = [];
  let callCount = 0;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    callCount += 1;

    const message = callCount === 1
      ? {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_read_file",
              type: "function",
              function: { name: "read_file", arguments: JSON.stringify({ path: "package.json" }) },
            },
            {
              id: "call_bash",
              type: "function",
              function: { name: "bash", arguments: JSON.stringify({ command: "printf 'agent-test'" }) },
            },
            {
              id: "call_invalid",
              type: "function",
              function: { name: "write_file", arguments: JSON.stringify({ path: "unused" }) },
            },
          ],
        }
      : { role: "assistant", content: "I read the package file." };

    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      id: `test-${callCount}`,
      object: "chat.completion",
      created: 0,
      model: "test-model",
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      choices: [{ index: 0, message, finish_reason: callCount === 1 ? "tool_calls" : "stop" }],
    }));
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const previous = {
    key: process.env.AZURE_OPENAI_API_KEY,
    version: process.env.AZURE_OPENAI_API_VERSION,
    deployment: process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME,
    endpoint: process.env.AZURE_OPENAI_ENDPOINT,
    tracing: process.env.LANGSMITH_TRACING,
    provider: process.env.AZURE_HARNESS_PROVIDER,
  };
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    process.env.AZURE_OPENAI_API_KEY = "test-key";
    process.env.AZURE_OPENAI_API_VERSION = "2024-02-01";
    process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME = "test-deployment";
    process.env.AZURE_OPENAI_ENDPOINT = `http://127.0.0.1:${address.port}`;
    process.env.LANGSMITH_TRACING = "false";
    delete process.env.AZURE_HARNESS_PROVIDER;

    const messages: BaseMessage[] = [new HumanMessage("Read package.json")];
    await runAgent(messages, {
      system: SYSTEM, tools: TOOLS, log: () => {}, ask: async () => false, budget: budget(),
    });

    assert.equal(messages.length, 6);
    assert.equal(messages.at(-1)?.text, "I read the package file.");
    assert.equal(requests[0].messages[0].role, "system");
    assert.equal(
      requests[0].messages[0].content,
      "You are a coding agent working in the current folder. Read before you edit. Keep answers short.",
    );
    assert.deepEqual(requests[0].tools.map((item) => item.function.name), [
      "read_file", "list_files", "write_file", "edit_file", "bash",
    ]);
    const toolResults = requests[1].messages.filter((message) => message.role === "tool");
    assert.deepEqual(toolResults.map((item) => item.tool_call_id), ["call_read_file", "call_bash", "call_invalid"]);
    assert.match(String(toolResults[0].content), /"name": "harness-workshop"/);
    assert.match(String(toolResults[1].content), /person said no/);
    assert.match(String(toolResults[2].content), /content/);
    assert.ok(isToolMessage(messages[4]));
    assert.equal(messages[4].status, "error");
    assert.ok(isToolMessage(messages[3]));
    assert.equal(messages[3].status, "error");
    assert.ok(
      requests[1].messages.some(
        (message) =>
          message.role === "system" &&
          message.content ===
            "You are a coding agent working in the current folder. Read before you edit. Keep answers short.",
      ),
    );
  } finally {
    if (previous.key === undefined) delete process.env.AZURE_OPENAI_API_KEY;
    else process.env.AZURE_OPENAI_API_KEY = previous.key;
    if (previous.version === undefined) delete process.env.AZURE_OPENAI_API_VERSION;
    else process.env.AZURE_OPENAI_API_VERSION = previous.version;
    if (previous.deployment === undefined) delete process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME;
    else process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME = previous.deployment;
    if (previous.endpoint === undefined) delete process.env.AZURE_OPENAI_ENDPOINT;
    else process.env.AZURE_OPENAI_ENDPOINT = previous.endpoint;
    if (previous.tracing === undefined) delete process.env.LANGSMITH_TRACING;
    else process.env.LANGSMITH_TRACING = previous.tracing;
    if (previous.provider === undefined) delete process.env.AZURE_HARNESS_PROVIDER;
    else process.env.AZURE_HARNESS_PROVIDER = previous.provider;
    server.close();
    await once(server, "close");
  }
});
