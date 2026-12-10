import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { test } from "node:test";

const execFileAsync = promisify(execFile);

type CapturedSpan = {
  name: string;
  id: string;
  traceId: string;
  parent?: string;
  attributes: Record<string, unknown>;
  status: { code: number; message?: string };
};

const script = `
  import { LangChainInstrumentation } from "@arizeai/openinference-instrumentation-langchain";
  import { register } from "@arizeai/phoenix-otel";
  import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
  import * as CallbackManager from "@langchain/core/callbacks/manager";
  import { HumanMessage } from "@langchain/core/messages";
  import { runAgent } from "./langchain-azure-openai/agent.ts";
  import { lead } from "./langchain-azure-openai/phases.ts";
  import { tool } from "./langchain-azure-openai/tools.ts";
  import { traceTurn } from "./langchain-azure-openai/tracing.ts";
  const exporter = new InMemorySpanExporter();
  const provider = register({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  new LangChainInstrumentation({ tracerProvider: provider }).manuallyInstrument(CallbackManager);
  const tools = [tool("read_demo", "Read synthetic content", { path: "path" }, async () => "A".repeat(13000) + "END-RAW")];
  const history = [new HumanMessage("first turn")];
  await traceTurn("first turn", () => runAgent(history, lead("system", tools, () => {})));
  history.push(new HumanMessage("second turn"));
  await traceTurn("second turn", () => runAgent(history, lead("system", tools, () => {})));
  const spans = exporter.getFinishedSpans().map((span) => ({
    name: span.name,
    id: span.spanContext().spanId,
    traceId: span.spanContext().traceId,
    parent: span.parentSpanContext?.spanId,
    attributes: span.attributes,
    status: span.status,
  }));
  console.log(JSON.stringify(spans));
  await provider.shutdown();
`;

for (const provider of ["azure", "ollama"] as const) {
  test(`${provider} traces nested phases, model calls, and full tool output`, async () => {
    const requests: Array<{ messages: Array<Record<string, unknown>> }> = [];
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      requests.push(JSON.parse(body));
      const step = requests.length;
      const call = step === 1 ? { name: "run_phase", args: { brief: "inspect synthetic content" } }
        : step === 2 ? { name: "read_demo", args: { path: "synthetic" } }
        : undefined;
      const text = step === 3 ? "phase result" : step === 4 ? "lead result" : "second result";
      if (provider === "azure") {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          id: `test-${step}`, object: "chat.completion", created: 0, model: "test",
          usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
          choices: [{
            index: 0,
            message: call ? {
              role: "assistant", content: null,
              tool_calls: [{ id: `call-${step}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }],
            } : { role: "assistant", content: text },
            finish_reason: call ? "tool_calls" : "stop",
          }],
        }));
      } else {
        res.writeHead(200, { "content-type": "application/x-ndjson" }).end(`${JSON.stringify({
          model: "test", created_at: "2026-01-01T00:00:00Z",
          message: { role: "assistant", content: call ? "" : text, ...(call ? { tool_calls: [{ function: { name: call.name, arguments: call.args } }] } : {}) },
          done: true, done_reason: "stop", prompt_eval_count: 3, eval_count: 1,
        })}\n`);
      }

    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const endpoint = `http://127.0.0.1:${address.port}`;
    try {
      const result = await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
        env: {
          ...process.env,
          AZURE_HARNESS_PROVIDER: provider,
          AZURE_OPENAI_ENDPOINT: endpoint,
          AZURE_OPENAI_BASE_PATH: "",
          AZURE_OPENAI_API_KEY: "test-key",
          AZURE_OPENAI_API_VERSION: "2024-02-01",
          OLLAMA_URL: endpoint,
          OLLAMA_MODEL: "test",
          LANGSMITH_TRACING: "false",
        },
        timeout: 15_000,
        maxBuffer: 2_000_000,
      });
      const spans = JSON.parse(result.stdout) as CapturedSpan[];
      const named = (name: string) => spans.find((span) => span.name === name);
      const firstTurn = spans.find((span) => span.name === "agent.turn" && span.attributes["input.value"] === "first turn");
      const lead = spans.find((span) => span.name === "agent.lead" && span.parent === firstTurn?.id);
      const phaseTool = spans.find((span) => span.name === "run_phase" && span.parent === lead?.id);
      const phase = named("agent.phase");
      const readTool = spans.find((span) => span.name === "read_demo" && span.parent === phase?.id);
      assert.ok(firstTurn && lead && phaseTool && phase && readTool, JSON.stringify(spans.map(({ name, parent, id }) => ({ name, parent, id }))));
      assert.equal(phase.parent, phaseTool.id);
      assert.equal(readTool.attributes["output.value"], `${"A".repeat(13000)}END-RAW`);
      const models = spans.filter((span) => span.attributes["openinference.span.kind"] === "LLM");
      assert.equal(models.length, 5);
      assert.ok(models.some((span) => span.parent === lead.id));
      assert.ok(models.some((span) => span.parent === phase.id));
      assert.ok(models.every((span) => span.traceId === firstTurn.traceId || span.parent !== lead.id));
      assert.ok(models.some((span) => span.attributes["llm.token_count.prompt"] === 3));
      assert.ok(models.some((span) => String(span.attributes["input.value"]).includes("first turn")));
      assert.ok(models.some((span) => String(span.attributes["output.value"]).includes("lead result")));
      assert.equal(requests.length, 5);
      const phaseMessages = JSON.stringify(requests[2].messages);
      assert.match(phaseMessages, /\[cut:/);
      assert.doesNotMatch(phaseMessages, /END-RAW/);
    } finally {
      server.close();
      await once(server, "close");
    }
  });
}

test("refused tools, tool errors, and model errors preserve behavior and record failures", async () => {
  const requests: Array<{ messages: Array<Record<string, unknown>> }> = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    const step = requests.length;
    if (step === 4) {
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "synthetic model failure" } }));
      return;
    }
    const name = step === 1 ? "write_file" : step === 2 ? "missing_tool" : undefined;
    const args = name === "write_file" ? { path: "synthetic" } : {};
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      id: `test-${step}`, object: "chat.completion", created: 0, model: "test",
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      choices: [{
        index: 0,
        message: name ? {
          role: "assistant", content: null,
          tool_calls: [{ id: `call-${step}`, type: "function", function: { name, arguments: JSON.stringify(args) } }],
        } : { role: "assistant", content: "agent recovered" },
        finish_reason: name ? "tool_calls" : "stop",
      }],
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const errorScript = `
    import { LangChainInstrumentation } from "@arizeai/openinference-instrumentation-langchain";
    import { register } from "@arizeai/phoenix-otel";
    import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
    import * as CallbackManager from "@langchain/core/callbacks/manager";
    import { HumanMessage } from "@langchain/core/messages";
    import { runAgent } from "./langchain-azure-openai/agent.ts";
    import { lead } from "./langchain-azure-openai/phases.ts";
    import { tool } from "./langchain-azure-openai/tools.ts";
    import { traceTurn } from "./langchain-azure-openai/tracing.ts";
    const exporter = new InMemorySpanExporter();
    const provider = register({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    new LangChainInstrumentation({ tracerProvider: provider }).manuallyInstrument(CallbackManager);
    let writes = 0;
    const tools = [tool("write_file", "Write", { path: "path" }, async () => { writes++; return "written"; })];
    const agent = () => lead("system", tools, () => {}, async () => false);
    const answer = await traceTurn("first", () => runAgent([new HumanMessage("first")], agent()));
    let error = "";
    try { await traceTurn("second", () => runAgent([new HumanMessage("second")], agent())); }
    catch (e) { error = String(e); }
    const spans = exporter.getFinishedSpans().map((span) => ({
      name: span.name, status: span.status, attributes: span.attributes,
    }));
    console.log(JSON.stringify({ answer, writes, error, spans }));
    await provider.shutdown();
  `;
  try {
    const result = await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", errorScript], {
      env: {
        ...process.env,
        AZURE_HARNESS_PROVIDER: "azure",
        AZURE_OPENAI_ENDPOINT: `http://127.0.0.1:${address.port}`,
        AZURE_OPENAI_BASE_PATH: "",
        AZURE_OPENAI_API_KEY: "test-key",
        AZURE_OPENAI_API_VERSION: "2024-02-01",
        LANGSMITH_TRACING: "false",
      },
      timeout: 15_000,
    });
    const data = JSON.parse(result.stdout) as { answer: string; writes: number; error: string; spans: CapturedSpan[] };
    assert.equal(data.answer, "agent recovered");
    assert.equal(data.writes, 0);
    assert.match(data.error, /synthetic model failure/);
    assert.match(JSON.stringify(requests[1].messages), /person said no/);
    assert.match(JSON.stringify(requests[2].messages), /No tool called missing_tool/);
    for (const name of ["write_file", "missing_tool"]) {
      const span = data.spans.find((item) => item.name === name && item.attributes["openinference.span.kind"] === "TOOL");
      assert.equal(span?.status.code, 2);
      assert.ok(span.status.message);
    }
    assert.ok(data.spans.some((span) => span.attributes["openinference.span.kind"] === "LLM" && span.status.code === 2));
    assert.ok(data.spans.some((span) => span.name === "agent.turn" && span.status.code === 2));
  } finally {
    server.close();
    await once(server, "close");
  }
});
