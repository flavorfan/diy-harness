import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { promisify } from "node:util";
import { test } from "node:test";

const execFileAsync = promisify(execFile);

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}/v1/traces`;
}

async function child(env: Record<string, string>, script: string) {
  return execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    env: { ...process.env, ...env },
    timeout: 15_000,
  });
}

const runTrace = `
  import { initTracing, shutdownTracing } from "./langchain-azure-openai/tracing.ts";
  import { trace } from "@opentelemetry/api";
  import { RunnableLambda } from "@langchain/core/runnables";
  const provider = initTracing();
  trace.getTracer("test").startSpan("synthetic-test-span").end();
  await RunnableLambda.from((input) => input).withConfig({ runName: "synthetic-langchain-span" }).invoke("test");
  await shutdownTracing(provider);
  console.log(provider ? "enabled" : "disabled");
`;

const runAgentWithTracing = `
  import { initTracing, shutdownTracing } from "./langchain-azure-openai/tracing.ts";
  import { runAgent } from "./langchain-azure-openai/agent.ts";
  import { budget } from "./langchain-azure-openai/guardrails.ts";
  import { HumanMessage } from "@langchain/core/messages";
  const provider = initTracing();
  const answer = await runAgent([new HumanMessage("hello")], {
    system: "test", tools: [], log: () => {}, budget: budget(),
  });
  console.log(answer);
  await shutdownTracing(provider);
`;

const runTurns = `
  import { register } from "@arizeai/phoenix-otel";
  import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
  import { traceTurn } from "./langchain-azure-openai/tracing.ts";
  const exporter = new InMemorySpanExporter();
  const provider = register({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  await traceTurn("first", async () => "one");
  await traceTurn("second", async () => "two");
  const spans = exporter.getFinishedSpans().map((span) => ({
    traceId: span.spanContext().traceId,
    parent: span.parentSpanContext?.spanId,
    sessionId: span.attributes["session.id"],
    input: span.attributes["input.value"],
    output: span.attributes["output.value"],
  }));
  console.log(JSON.stringify(spans));
  await provider.shutdown();
`;

test("turns have separate traces and a process-scoped session id", async () => {
  const first = await child({ PHOENIX_TRACING_ENABLED: "true" }, runTurns);
  const second = await child({ PHOENIX_TRACING_ENABLED: "true" }, runTurns);
  const spans = JSON.parse(first.stdout) as Array<{
    traceId: string; parent?: string; sessionId: string; input: string; output: string;
  }>;
  const other = JSON.parse(second.stdout) as Array<{ sessionId: string }>;
  assert.equal(spans.length, 2);
  assert.notEqual(spans[0].traceId, spans[1].traceId);
  assert.equal(spans[0].sessionId, spans[1].sessionId);
  assert.notEqual(spans[0].sessionId, other[0].sessionId);
  assert.equal(spans[0].parent, undefined);
  assert.equal(spans[1].parent, undefined);
  assert.deepEqual(spans.map(({ input, output }) => [input, output]), [["first", "one"], ["second", "two"]]);
  const disabled = await child({ PHOENIX_TRACING_ENABLED: "false" }, runTurns);
  assert.deepEqual(JSON.parse(disabled.stdout), []);
});

test("Phoenix tracing is opt-in and exports to the configured endpoint", async () => {
  const received: Buffer[] = [];
  const paths: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    received.push(Buffer.concat(chunks));
    paths.push(req.url ?? "");
    res.writeHead(200).end();
  });
  const endpoint = await listen(server);
  try {
    const disabled = await child({
      PHOENIX_TRACING_ENABLED: "false",
      PHOENIX_COLLECTOR_ENDPOINT: endpoint,
    }, runTrace);
    assert.match(disabled.stdout, /disabled/);
    assert.equal(received.length, 0);

    const enabled = await child({
      PHOENIX_TRACING_ENABLED: "true",
      PHOENIX_COLLECTOR_ENDPOINT: endpoint,
    }, runTrace);
    assert.match(enabled.stdout, /enabled/);
    assert.deepEqual(paths, ["/v1/traces"]);
    assert.ok(received[0].includes(Buffer.from("synthetic-test-span")));
    assert.ok(received[0].includes(Buffer.from("synthetic-langchain-span")));
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("an unreachable Phoenix collector does not prevent normal execution", async () => {
  const model = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      id: "test", object: "chat.completion", created: 0, model: "test",
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      choices: [{ index: 0, message: { role: "assistant", content: "agent completed" }, finish_reason: "stop" }],
    }));
  });
  const modelEndpoint = (await listen(model)).replace("/v1/traces", "");
  const collector = createServer();
  const endpoint = await listen(collector);
  collector.close();
  await once(collector, "close");
  try {
    const result = await child({
      PHOENIX_TRACING_ENABLED: "true",
      PHOENIX_COLLECTOR_ENDPOINT: endpoint,
      AZURE_HARNESS_PROVIDER: "azure",
      AZURE_OPENAI_ENDPOINT: modelEndpoint,
      AZURE_OPENAI_BASE_PATH: "",
      AZURE_OPENAI_API_KEY: "test-key",
      AZURE_OPENAI_API_VERSION: "2024-02-01",
      LANGSMITH_TRACING: "false",
    }, runAgentWithTracing);
    assert.match(result.stdout, /agent completed/);
    assert.match(result.stderr, /Phoenix trace export failed/);
  } finally {
    model.close();
    await once(model, "close");
  }
});

test("Phoenix tracing warns on export and initialization failures", async () => {
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(400).end("failed");
  });
  const endpoint = await listen(server);
  try {
    const failed = await child({
      PHOENIX_TRACING_ENABLED: "true",
      PHOENIX_COLLECTOR_ENDPOINT: endpoint,
    }, runTrace);
    assert.match(failed.stdout, /enabled/);
    assert.match(failed.stderr, /Phoenix trace export failed/);

    const invalid = await child({
      PHOENIX_TRACING_ENABLED: "true",
      PHOENIX_COLLECTOR_ENDPOINT: "not-a-url",
    }, runTrace);
    assert.match(invalid.stdout, /disabled/);
    assert.match(invalid.stderr, /Phoenix tracing initialization failed/);
  } finally {
    server.close();
    await once(server, "close");
  }
});
