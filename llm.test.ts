import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { getLLM } from "./llm.js";

const envNames = [
  "AZURE_OPENAI_API_KEY",
  "AZURE_OPENAI_API_VERSION",
  "AZURE_OPENAI_API_INSTANCE_NAME",
  "AZURE_OPENAI_API_DEPLOYMENT_NAME",
  "AZURE_OPENAI_ENDPOINT",
  "AZURE_OPENAI_BASE_PATH",
  "LANGSMITH_TRACING",
] as const;

async function withEnv(
  values: Record<string, string>,
  run: () => void | Promise<void>,
): Promise<void> {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]));
  for (const name of envNames) delete process.env[name];
  Object.assign(process.env, values);
  try {
    await run();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("missing API key gives an actionable error", async () => {
  await withEnv({}, () => {
    assert.throws(() => getLLM(), /Missing required environment variable: AZURE_OPENAI_API_KEY/);
  });
});

test("invalid endpoint is reported before making a request", async () => {
  await withEnv(
    {
      AZURE_OPENAI_API_KEY: "test-key",
      AZURE_OPENAI_API_VERSION: "2024-02-01",
      AZURE_OPENAI_API_INSTANCE_NAME: "test-resource",
      AZURE_OPENAI_ENDPOINT: "not-a-url",
    },
    () => {
      assert.throws(() => getLLM(), /AZURE_OPENAI_ENDPOINT must be a valid HTTP\(S\) URL/);
    },
  );
});

test("configured endpoint can invoke the deployment without an instance name", async () => {
  let requestUrl: string | undefined;
  const server = createServer((request, response) => {
    requestUrl = request.url;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      id: "test",
      object: "chat.completion",
      created: 0,
      model: "test-model",
      choices: [{ index: 0, message: { role: "assistant", content: "Paris" }, finish_reason: "stop" }],
    }));
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await withEnv(
      {
        AZURE_OPENAI_API_KEY: "test-key",
        AZURE_OPENAI_API_VERSION: "2024-02-01",
        AZURE_OPENAI_API_DEPLOYMENT_NAME: "test-deployment",
        AZURE_OPENAI_ENDPOINT: `http://127.0.0.1:${address.port}`,
      },
      async () => {
        const result = await getLLM().invoke("What is the capital of France?");
        assert.equal(result.text, "Paris");
        assert.equal(
          requestUrl,
          "/openai/deployments/test-deployment/chat/completions?api-version=2024-02-01",
        );
      },
    );
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("harness processes multiple input lines and exits at EOF", async () => {
  const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    bodies.push(JSON.parse(body));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      id: "test",
      object: "chat.completion",
      created: 0,
      model: "test-model",
      choices: [{ index: 0, message: { role: "assistant", content: "Answer" }, finish_reason: "stop" }],
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const child = spawn(process.execPath, ["--import", "tsx", "harness-azureopenai.ts"], {
      env: {
        PATH: process.env.PATH,
        AZURE_OPENAI_API_KEY: "test-key",
        AZURE_OPENAI_API_VERSION: "2024-02-01",
        AZURE_OPENAI_API_DEPLOYMENT_NAME: "test-deployment",
        AZURE_OPENAI_ENDPOINT: `http://127.0.0.1:${address.port}`,
      },
    });
    let output = "";
    let errors = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { errors += chunk; });
    child.stdin.end("First\nSecond\n");
    const [exitCode] = await once(child, "close");
    assert.equal(exitCode, 0, errors);
    assert.equal((output.match(/ai> Answer/g) ?? []).length, 2);
    assert.deepEqual(bodies[1].messages.map((message) => message.role), ["user", "assistant", "user"]);
    assert.equal(bodies[1].messages[2].content, "Second");
  } finally {
    server.close();
    await once(server, "close");
  }
});
