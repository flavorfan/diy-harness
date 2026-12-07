import { BaseMessage, HumanMessage } from "@langchain/core/messages";
import { createInterface } from "node:readline/promises";
import { getLLM } from "./llm.js";
// ------- approach 1
// const model = getLLM();
// const terminal = createInterface({ input: process.stdin, output: process.stdout });
// const lines = terminal[Symbol.asyncIterator]();
// const messages: BaseMessage[] = [];
// let closed = false;
// terminal.once("close", () => { closed = true; });

// terminal.setPrompt("\nyou> ");
// if (process.stdin.isTTY && !closed) terminal.prompt();
// try {
//   while (true) {
//     const { value: ask, done } = await lines.next();
//     if (done) break;

//     if (ask.trim()) {
//       messages.push(new HumanMessage(ask));
//       const response = await model.invoke(messages);
//       messages.push(response);
//       console.log("\nai>", response.content);
//     }
//     if (process.stdin.isTTY && !closed) terminal.prompt();
//   }
// } finally {
//   terminal.close();
// }


const model = getLLM();
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const messages: BaseMessage[] = [];

while (true) {
  const ask = await terminal.question("\nyou> ");
  if (!ask.trim()) continue;
  messages.push(new HumanMessage(ask));

  const response = await model.invoke(messages);

  // Append the whole content, never just the text: the history only ever grows.
  messages.push(response);
  console.log("\nai>", response.content);
}
