import assert from "node:assert/strict";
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
  "AZURE_HARNESS_PROVIDER",
  "OLLAMA_MODEL",
  "OLLAMA_URL",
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

test("unknown provider and invalid Ollama URL are rejected", async () => {
  await withEnv({ AZURE_HARNESS_PROVIDER: "other" }, () => {
    assert.throws(() => getLLM(), /Unknown AZURE_HARNESS_PROVIDER/);
  });
  await withEnv({ AZURE_HARNESS_PROVIDER: "ollama", OLLAMA_URL: "invalid" }, () => {
    assert.throws(() => getLLM(), /OLLAMA_URL must be a valid HTTP\(S\) URL/);
  });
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

