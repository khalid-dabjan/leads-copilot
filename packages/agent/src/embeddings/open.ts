import { createEmbedder } from "./client.js";
import { EmbeddingConfigError, loadEmbeddingConfig } from "./config.js";
import { createLoggedEmbedder, type LoggedEmbedder } from "./logging.js";

/** The embedder for a CLI or eval run, or null with the reason soft ranking is off. */
export function openEmbedder(env: Record<string, string | undefined> = process.env): { embedder: LoggedEmbedder | null; status: string } {
  try {
    const config = loadEmbeddingConfig(env);
    return { embedder: createLoggedEmbedder(createEmbedder(config)), status: `on (${config.model})` };
  } catch (err) {
    if (err instanceof EmbeddingConfigError) return { embedder: null, status: `off: ${err.message}` };
    throw err;
  }
}
