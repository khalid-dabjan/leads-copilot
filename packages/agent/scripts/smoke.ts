/**
 * Smoke test: one tiny call per model tier through the configured provider.
 *
 *   pnpm smoke                                   provider and models from .env
 *   pnpm smoke --provider bedrock                force a provider
 *   pnpm smoke --provider bedrock --region us-east-1 anthropic.claude-haiku-4-5
 *                                                override region and model IDs
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  LlmConfigError,
  LlmProvider,
  MODEL_TIERS,
  createMessagesClient,
  loadLlmConfig,
  type LlmConfig,
} from "../src/llm/index.js";
import { openEmbedder } from "../src/embeddings/index.js";

const envPath = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

const args = process.argv.slice(2).filter((a) => a !== "--");
function takeFlag(name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
}
const providerArg = takeFlag("--provider");
const regionArg = takeFlag("--region");

let config: LlmConfig;
try {
  config = loadLlmConfig(
    { ...process.env, ...(regionArg ? { AWS_REGION: regionArg } : {}) },
    providerArg ? { provider: LlmProvider.parse(providerArg) } : {},
  );
} catch (err) {
  console.error(err instanceof LlmConfigError ? `Config error: ${err.message}` : err);
  process.exit(1);
}

const models = args.length ? args : MODEL_TIERS.map((t) => config.models[t]);
const where = config.provider === "bedrock" ? ` region=${config.region} profile=${config.profile ?? "(default chain)"}` : "";
console.log(`provider=${config.provider}${where}\n`);

const client = createMessagesClient(config);
let failed = false;

for (const model of models) {
  const started = Date.now();
  try {
    const msg = await client.messages.create({
      model,
      max_tokens: 50,
      messages: [{ role: "user", content: "Reply with exactly: it works" }],
    });
    const text = msg.content.find((b) => b.type === "text");
    console.log(`OK   ${model}  ${Date.now() - started}ms  in=${msg.usage.input_tokens} out=${msg.usage.output_tokens}`);
    console.log(`     "${text && text.type === "text" ? text.text : ""}"`);
  } catch (err) {
    failed = true;
    const message = err instanceof Error ? err.message : String(err);
    console.log(`FAIL ${model}\n     ${message}`);
    console.log(`     Hint: ${hint(message)}`);
  }
}
// Embeddings (D19): one tiny query embedding through the configured provider.
const { embedder, status } = openEmbedder();
if (!embedder) {
  console.log(`SKIP embeddings  ${status}`);
} else {
  try {
    const { vectors, log } = await embedder.embed(["it works"], "query", { runId: crypto.randomUUID(), conversationId: null, promptVersion: "smoke" });
    console.log(`OK   ${embedder.model}  ${log.latencyMs}ms  in=${log.inputTokens}  dims=${vectors[0]?.length ?? 0}`);
  } catch (err) {
    failed = true;
    console.log(`FAIL ${embedder.model} (embeddings)\n     ${err instanceof Error ? err.message : String(err)}`);
  }
}

process.exit(failed ? 1 : 0);

function hint(message: string): string {
  if (/not available for this account/i.test(message))
    return "account-level restriction on Bedrock. Needs an AWS support case; use --provider anthropic meanwhile.";
  if (/does not exist|not_found/i.test(message)) return "model ID not served for this provider/region/account. Check the ID or try another region.";
  if (/use case/i.test(message)) return "submit the Anthropic use case form in the Bedrock console, then retry in ~15 minutes.";
  if (/authentication|api.?key|401/i.test(message)) return "check ANTHROPIC_API_KEY in .env.";
  if (/credential|signature|security token/i.test(message)) return "check AWS_PROFILE and AWS_REGION; run: aws sts get-caller-identity --profile <name>";
  if (/rate|429|overloaded|529/i.test(message)) return "rate limited or overloaded; retry in a minute.";
  if (/connection/i.test(message)) return "network problem, or a typo in AWS_REGION.";
  return "see the error above.";
}
