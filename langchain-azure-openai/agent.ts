import type { BaseMessage, ToolCall } from "@langchain/core/messages";
import { ToolMessage } from "@langchain/core/messages";
import { TOOLS } from "./coding.js";
import { budget } from "./guardrails.js";
import { getLLM } from "./llm.js";
import { log, type confirm } from "./terminal.js";
import { runTool } from "./tools.js";

export async function runAgent(
  messages: BaseMessage[],
  write: typeof log = log,
  ask?: typeof confirm,
): Promise<void> {
  const model = getLLM().bindTools(TOOLS);
  const used = budget();

  while (true) {
    if (used.spent()) {
      write(`\n! stopped after ${used}. Say "go on" to continue.`);
      return;
    }
    const response = await model.invoke(messages);
    const usage = response.usage_metadata;
    const total = usage?.total_tokens;
    if (typeof total !== "number" || !Number.isFinite(total) || total < 0) {
      throw new Error(
        "Model response is missing valid token usage; cannot enforce the token budget.",
      );
    }
    used.count(total);
    messages.push(response);
    const calls = response.tool_calls ?? [];

    if (response.text) write(`\nai> ${response.text}`);
    const reason =
      response.response_metadata.normalized_finish_reason ??
      response.response_metadata.finish_reason;
    if (reason === "length" || reason === "max_tokens")
      write("\n! the answer was cut off at max_tokens");
    if (reason === "refusal" || response.additional_kwargs.refusal)
      write("\n! the model declined this one");

    if (calls.length === 0) {
      return;
    }

    messages.push(...(await runTools(calls, write, ask)));
  }
}

async function runTools(
  calls: ToolCall[],
  write: typeof log,
  ask?: typeof confirm,
): Promise<ToolMessage[]> {
  const results: ToolMessage[] = [];
  for (const call of calls) {
    if (!call.id) throw new Error(`Tool call ${call.name} is missing an id`);
    write(`  ↳ ${call.name} ${JSON.stringify(call.args)}`);
    try {
      const output = await runTool(TOOLS, call.name, call.args, ask);
      results.push(new ToolMessage({ content: output, tool_call_id: call.id }));
    } catch (error) {
      const message = String(error);
      write(`! ${message}`);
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
