import { LangChainInstrumentation } from "@arizeai/openinference-instrumentation-langchain";
import { OTLPTraceExporter, register, type NodeTracerProvider } from "@arizeai/phoenix-otel";
import * as CallbackManager from "@langchain/core/callbacks/manager";
import { context, ROOT_CONTEXT, SpanStatusCode, trace, type Attributes, type Context } from "@opentelemetry/api";
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { randomUUID } from "node:crypto";

const DEFAULT_ENDPOINT = "http://localhost:6006/v1/traces";
const SHUTDOWN_TIMEOUT_MS = 3_000;
const sessionId = randomUUID();

export async function traceTurn(input: string, run: () => Promise<string>): Promise<string> {
  return traceSpan("agent.turn", "CHAIN", input, run, { "session.id": sessionId }, ROOT_CONTEXT);
}

export async function traceSpan(
  name: string,
  kind: "CHAIN" | "TOOL",
  input: string | (() => string),
  run: () => Promise<string>,
  attributes: Attributes = {},
  parent?: Context,
): Promise<string> {
  if (process.env.PHOENIX_TRACING_ENABLED !== "true") return run();
  const tracer = trace.getTracer("diy-harness");
  return tracer.startActiveSpan(name, {
    attributes: {
      "openinference.span.kind": kind,
      ...attributes,
    },
  }, parent ?? context.active(), async (span) => {
    try {
      if (span.isRecording()) {
        try {
          span.setAttribute("input.value", typeof input === "function" ? input() : input);
        } catch (error) {
          console.warn(`! Phoenix trace input serialization failed: ${String(error)}`);
        }
      }
      const output = await run();
      if (kind !== "TOOL") span.setAttribute("output.value", output);
      span.setStatus({ code: SpanStatusCode.OK });
      return output;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
      if (error instanceof Error) span.recordException(error);
      throw error;
    } finally {
      span.end();
    }
  });
}

export function recordToolOutput(output: string): void {
  if (process.env.PHOENIX_TRACING_ENABLED !== "true") return;
  trace.getActiveSpan()?.setAttribute("output.value", output);
}

export function initTracing(): NodeTracerProvider | undefined {
  if (process.env.PHOENIX_TRACING_ENABLED !== "true") return undefined;

  let provider: NodeTracerProvider | undefined;
  try {
    const endpoint = process.env.PHOENIX_COLLECTOR_ENDPOINT || DEFAULT_ENDPOINT;
    const url = new URL(endpoint);
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw new Error("PHOENIX_COLLECTOR_ENDPOINT must be an HTTP(S) URL");

    let warned = false;
    class WarningExporter extends OTLPTraceExporter {
      override export(
        spans: Parameters<OTLPTraceExporter["export"]>[0],
        callback: Parameters<OTLPTraceExporter["export"]>[1],
      ): void {
        super.export(spans, (result) => {
          if (result.code !== 0 && !warned) {
            warned = true;
            console.warn(`! Phoenix trace export failed: ${result.error?.message ?? "unknown error"}`);
          }
          callback(result);
        });
      }
    }

    const exporter = new WarningExporter({ url: endpoint, timeoutMillis: 2_000 });
    provider = register({
      projectName: "diy-harness",
      spanProcessors: [new BatchSpanProcessor(exporter, {
        scheduledDelayMillis: 1_000,
        exportTimeoutMillis: 2_500,
      })],
    });
    new LangChainInstrumentation({ tracerProvider: provider }).manuallyInstrument(CallbackManager);
    return provider;
  } catch (error) {
    console.warn(`! Phoenix tracing initialization failed: ${String(error)}`);
    if (provider) void shutdownTracing(provider);
    return undefined;
  }
}

export async function shutdownTracing(provider: NodeTracerProvider | undefined): Promise<void> {
  if (!provider) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      provider.shutdown(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("shutdown timed out")), SHUTDOWN_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    console.warn(`! Phoenix tracing shutdown failed: ${String(error)}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
