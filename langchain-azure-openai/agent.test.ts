import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { HumanMessage } from "@langchain/core/messages";
import { runAgent } from "./agent.js";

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
          tool_calls: [{
            id: "call_read_file",
            type: "function",
            function: { name: "read_file", arguments: JSON.stringify({ path: "package.json" }) },
          }],
        }
      : { role: "assistant", content: "I read the package file." };

    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      id: `test-${callCount}`,
      object: "chat.completion",
      created: 0,
      model: "test-model",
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
  };
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    process.env.AZURE_OPENAI_API_KEY = "test-key";
    process.env.AZURE_OPENAI_API_VERSION = "2024-02-01";
    process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME = "test-deployment";
    process.env.AZURE_OPENAI_ENDPOINT = `http://127.0.0.1:${address.port}`;
    process.env.LANGSMITH_TRACING = "false";

    const messages = [new HumanMessage("Read package.json")];
    await runAgent(messages, () => {});

    assert.equal(messages.length, 4);
    assert.equal(messages.at(-1)?.text, "I read the package file.");
    assert.equal(requests[0].tools[0].function.name, "read_file");
    const toolResult = requests[1].messages.find((message) => message.role === "tool");
    assert.equal(toolResult?.tool_call_id, "call_read_file");
    assert.match(String(toolResult?.content), /"name": "harness-workshop"/);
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
    server.close();
    await once(server, "close");
  }
});
