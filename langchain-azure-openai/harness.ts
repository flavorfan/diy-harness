import { BaseMessage, HumanMessage } from "@langchain/core/messages";
import { runAgent } from "./agent.js";
import { SYSTEM, TOOLS } from "./coding.js";
import { lead } from "./phases.js";
import { log, prompt } from "./terminal.js";

const messages: BaseMessage[] = [];

while (true) {
  const line = await prompt();
  if (!line.trim()) continue;
  messages.push(new HumanMessage(line));
  await runAgent(messages, lead(SYSTEM, TOOLS, log));
}
