import type { BaseMessage, ToolCall } from "@langchain/core/messages";
import { SystemMessage, ToolMessage } from "@langchain/core/messages";
import { ChatOllama } from "@langchain/ollama";
import { reportUsage, UsageError, validateOllamaUsage } from "./context.js";
import type { budget } from "./guardrails.js";
import { getLLM } from "./llm.js";
import type { confirm, log } from "./terminal.js";
import { runTool, type Tool } from "./tools.js";
import { traceSpan } from "./tracing.js";

export type Agent = {
  system: string;
  tools: Tool[];
  log: typeof log;
  ask?: typeof confirm;
  budget: ReturnType<typeof budget>;
  kind?: "lead" | "phase";
};

export async function runAgent(
  messages: BaseMessage[],
  agent: Agent,
): Promise<string> {
  return traceSpan(`agent.${agent.kind ?? "lead"}`, "CHAIN", () => JSON.stringify(messages), async () => {
    return runLoop(messages, agent);
  });
}

async function runLoop(messages: BaseMessage[], agent: Agent): Promise<string> {
  const llm = getLLM();
  const model = llm.bindTools(agent.tools);
  const used = agent.budget;
  let last = "";

  while (true) {
    if (used.spent()) {
      agent.log(`\n! stopped after ${used}. Say "go on" to continue.`);
      return `${last}${last ? "\n" : ""}[stopped at the cap: ${used}]`;
    }
    const response = await model.invoke([new SystemMessage(agent.system), ...messages]);
    if (llm instanceof ChatOllama) validateOllamaUsage(response.response_metadata);
    used.count(reportUsage(response.usage_metadata, agent.log));
    messages.push(response);
    const calls = response.tool_calls ?? [];

    if (response.text) {
      last = response.text;
      agent.log(`\nai> ${response.text}`);
    }
    const reason =
      response.response_metadata.normalized_finish_reason ??
      response.response_metadata.finish_reason;
    if (reason === "length" || reason === "max_tokens")
      agent.log("\n! the answer was cut off at max_tokens");
    if (reason === "refusal" || response.additional_kwargs.refusal)
      agent.log("\n! the model declined this one");

    if (calls.length === 0) {
      return last;
    }

    messages.push(...(await runTools(calls, agent)));
  }
}

async function runTools(
  calls: ToolCall[],
  agent: Agent,
): Promise<ToolMessage[]> {
  const results: ToolMessage[] = [];
  for (const call of calls) {
    if (!call.id) throw new Error(`Tool call ${call.name} is missing an id`);
    agent.log(`  ↳ ${call.name} ${JSON.stringify(call.args)}`);
    try {
      const output = await traceSpan(call.name, "TOOL", JSON.stringify(call.args), () =>
        runTool(agent.tools, call.name, call.args, agent.ask),
      );
      results.push(new ToolMessage({ content: output, tool_call_id: call.id }));
    } catch (error) {
      if (error instanceof Error && error.name === "ExitPromptError") throw error;
      if (error instanceof UsageError) throw error;
      const message = String(error);
      agent.log(`! ${message}`);
      results.push(
        new ToolMessage({
          content: message,
          tool_call_id: call.id,
          status: "error",
        }),
      );
    }
  }
  return results;
}
