import type { BaseMessage, ToolCall } from "@langchain/core/messages";
import { ToolMessage } from "@langchain/core/messages";
import { TOOLS } from "./coding.js";
import { getLLM } from "./llm.js";
import { log } from "./terminal.js";
import { runTool } from "./tools.js";

export async function runAgent(messages: BaseMessage[], write: typeof log = log): Promise<void> {
  const model = getLLM().bindTools(TOOLS);

  while (true) {
    const response = await model.invoke(messages);
    messages.push(response);
    const calls = response.tool_calls ?? [];

    if (calls.length === 0) {
      if (response.text) write(`\nai> ${response.text}`);
      return;
    }

    messages.push(...await runTools(calls, write));
  }
}

async function runTools(calls: ToolCall[], write: typeof log): Promise<ToolMessage[]> {
  const results: ToolMessage[] = [];
  for (const call of calls) {
    if (!call.id) throw new Error(`Tool call ${call.name} is missing an id`);
    write(`  ↳ ${call.name} ${JSON.stringify(call.args)}`);
    try {
      const output = await runTool(TOOLS, call.name, call.args);
      results.push(new ToolMessage({ content: output, tool_call_id: call.id }));
    } catch (error) {
      const message = String(error);
      write(`! ${message}`);
      results.push(new ToolMessage({ content: message, tool_call_id: call.id, status: "error" }));
    }
  }
  return results;
}
