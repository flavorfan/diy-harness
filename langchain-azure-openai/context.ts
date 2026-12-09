import type { UsageMetadata } from "@langchain/core/messages";

const MAX_RESULT = 12_000;

export class UsageError extends Error {}

// ChatOllama replaces missing counters with zero in usage_metadata.
export function validateOllamaUsage(metadata: Record<string, unknown>): void {
  for (const field of ["prompt_eval_count", "eval_count"]) {
    const value = metadata[field];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      throw new UsageError(
        `Ollama response is missing valid token usage (${field}); cannot enforce the token budget.`,
      );
  }
}

export function fit(output: string): string {
  if (output.length <= MAX_RESULT) return output;
  return `${output.slice(0, MAX_RESULT)}\n[cut: ${
    output.length - MAX_RESULT
  } more characters. Ask for a smaller part.]`;
}

export function reportUsage(
  usage: UsageMetadata | undefined,
  write: (line: string) => void,
): number {
  const validTokenCount = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;

  if (!usage) {
    throw new UsageError(
      "Model response is missing valid token usage (usage_metadata); cannot enforce the token budget.",
    );
  }

  const invalidCounts = [
    !validTokenCount(usage.input_tokens) && "input_tokens",
    usage.output_tokens !== undefined &&
      !validTokenCount(usage.output_tokens) &&
      "output_tokens",
    !validTokenCount(usage.total_tokens) && "total_tokens",
  ].filter((field): field is string => Boolean(field));
  if (invalidCounts.length > 0) {
    throw new UsageError(
      `Model response is missing valid token usage (${invalidCounts.join(
        ", ",
      )}); cannot enforce the token budget.`,
    );
  }

  const output = usage.output_tokens ?? usage.total_tokens - usage.input_tokens;
  if (!validTokenCount(output)) {
    throw new UsageError("Model response contains inconsistent token usage.");
  }

  const cached = usage.input_token_details?.cache_read ?? 0;
  if (!validTokenCount(cached)) {
    throw new UsageError("Model response contains invalid cached token usage.");
  }

  write(
    `  · ${usage.input_tokens} prompt tokens (${cached} cached), ${output} completion tokens`,
  );
  return usage.total_tokens;
}
