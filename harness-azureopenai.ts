import { BaseMessage, HumanMessage } from "@langchain/core/messages";
import { createInterface } from "node:readline/promises";
import { getLLM } from "./llm.js";

const model = getLLM();
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const messages: BaseMessage[] = [];
let closed = false;
terminal.once("close", () => { closed = true; });

terminal.setPrompt("\nyou> ");
if (process.stdin.isTTY && !closed) terminal.prompt();
try {
  for await (const ask of terminal) {
    if (ask.trim()) {
      messages.push(new HumanMessage(ask));
      const response = await model.invoke(messages);
      messages.push(response);
      console.log("\nai>", response.content);
    }
    if (process.stdin.isTTY && !closed) terminal.prompt();
  }
} finally {
  terminal.close();
}
