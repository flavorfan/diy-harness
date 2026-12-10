import { BaseMessage, HumanMessage } from "@langchain/core/messages";
import { runAgent } from "./agent.js";
import { SYSTEM, TOOLS } from "./coding.js";
import { lead } from "./phases.js";
import { log, prompt } from "./terminal.js";
import { initTracing, shutdownTracing, traceTurn } from "./tracing.js";

const messages: BaseMessage[] = [];
const tracerProvider = initTracing();

try {
  while (true) {
    const line = await prompt();
    if (!line.trim()) continue;
    messages.push(new HumanMessage(line));
    await traceTurn(line, () => runAgent(messages, lead(SYSTEM, TOOLS, log)));
  }
} catch (error) {
  if (!(error instanceof Error && error.name === "ExitPromptError")) throw error;
} finally {
  await shutdownTracing(tracerProvider);
}
