import { HumanMessage } from "@langchain/core/messages";
import { runAgent, type Agent } from "./agent.js";
import { budget } from "./guardrails.js";
import { tool, type Tool } from "./tools.js";

const LEAD =
  "For a job with several parts, plan the parts, then hand each one to run_phase with everything it needs to know. Check each note before the next phase.";
const PHASE =
  "You are doing one phase of a bigger job. Do it, then end with a note of at most five lines: what you did, what you found, what is left.";

export function lead(
  system: string,
  tools: Tool[],
  log: Agent["log"],
  ask?: Agent["ask"],
): Agent {
  const used = budget();
  const phase: Agent = {
    system: `${system} ${PHASE}`,
    tools,
    log: (line) =>
      log(
        line
          .split("\n")
          .map((part) => `  │ ${part}`)
          .join("\n"),
      ),
    ask,
    budget: used,
    kind: "phase",
  };
  const runPhase = tool(
    "run_phase",
    "Hand one part of the job to a fresh agent with an empty context. It returns a short note.",
    {
      brief:
        "Everything the phase needs: the goal, what to look at, what done looks like",
    },
    async ({ brief }) => {
      const note = await runAgent([new HumanMessage(brief)], phase);
      return note || "The phase ended without a note.";
    },
  );
  return {
    system: `${system} ${LEAD}`,
    tools: [...tools, runPhase],
    log,
    ask,
    budget: used,
  };
}
