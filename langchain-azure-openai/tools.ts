import { tool } from "@langchain/core/tools";
import { readFile } from "node:fs/promises";
import { z } from "zod";

export const readFileTool = tool(
  async ({ path }) => readFile(path, "utf8"),
  {
    name: "read_file",
    description: "Read a text file from the current project, by its path relative to the project root.",
    schema: z.object({
      path: z.string().describe("Like src/index.ts"),
    }),
  },
);

export const tools = [readFileTool];

export async function runTool(name: string, input: Record<string, unknown>): Promise<string> {
  if (name === "read_file") {
    if (typeof input.path !== "string") throw new Error("read_file requires a string path");
    return readFile(input.path, "utf8");
  }
  throw new Error(`No tool called ${name}`);
}
