import { AzureChatOpenAI } from "@langchain/openai";

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function optionalUrl(name: string): string | undefined {
  const value = process.env[name];
  if (!value) return undefined;
  if (!URL.canParse(value) || !["http:", "https:"].includes(new URL(value).protocol)) {
    throw new Error(`${name} must be a valid HTTP(S) URL`);
  }
  return value;
}

export function getLLM(): AzureChatOpenAI {
  const azureOpenAIApiKey = requiredEnv("AZURE_OPENAI_API_KEY");
  const azureOpenAIApiVersion = requiredEnv("AZURE_OPENAI_API_VERSION");
  const azureOpenAIBasePath = optionalUrl("AZURE_OPENAI_BASE_PATH");
  const azureOpenAIEndpoint = optionalUrl("AZURE_OPENAI_ENDPOINT");
  const azureOpenAIApiInstanceName =
    azureOpenAIBasePath || azureOpenAIEndpoint
      ? process.env.AZURE_OPENAI_API_INSTANCE_NAME
      : requiredEnv("AZURE_OPENAI_API_INSTANCE_NAME");

  return new AzureChatOpenAI({
    azureOpenAIApiKey,
    azureOpenAIApiInstanceName,
    azureOpenAIEndpoint,
    azureOpenAIBasePath,
    azureOpenAIApiDeploymentName:
      process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME || "gpt-5.4-2026-03-05",
    azureOpenAIApiVersion,
  });
}
