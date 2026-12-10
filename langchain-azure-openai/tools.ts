import { tool as langchainTool } from "@langchain/core/tools";
import { z } from "zod";
import { fit } from "./context.js";
import { gate } from "./guardrails.js";
import type { confirm } from "./terminal.js";
import { recordToolOutput } from "./tracing.js";

export type Input = Record<string, string>;

export function tool(
  name: string,
  description: string,
  fields: Input,
  run: (input: Input) => Promise<string>,
) {
  const shape = Object.fromEntries(
    Object.entries(fields).map(([key, about]) => [
      key,
      z.string().describe(about),
    ]),
  );
  return langchainTool(run, { name, description, schema: z.object(shape) });
}

export type Tool = ReturnType<typeof tool>;

export async function runTool(
  tools: Tool[],
  name: string,
  input: Record<string, unknown>,
  ask?: typeof confirm,
): Promise<string> {
  const found = tools.find((entry) => entry.name === name);
  if (!found) throw new Error(`No tool called ${name}`);
  const parsed = found.schema.parse(input);
  await gate(name, parsed, ask);
  const result = await found.invoke(parsed);
  if (typeof result !== "string")
    throw new Error(`Tool ${name} returned a non-string result`);
  recordToolOutput(result);
  return fit(result);
}
