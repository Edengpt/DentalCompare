import "server-only";
import { AnthropicExtractor } from "./anthropic-extractor";
import { ExtractorError, type DocumentExtractor, type ExtractInput } from "./types";

export * from "./types";

/**
 * Tries each extractor in turn, moving on only when one refuses.
 *
 * A refusal is the one failure another model may not share. A rate limit or
 * an outage is retried later by the job, and bad input fails everywhere, so
 * neither falls through: falling through would double the cost of every
 * outage for nothing.
 */
export class FallbackExtractor implements DocumentExtractor {
  readonly name: string;

  constructor(private readonly chain: DocumentExtractor[]) {
    if (chain.length === 0) throw new Error("FallbackExtractor needs at least one extractor");
    this.name = chain.map((e) => e.name).join(" -> ");
  }

  async extract(input: ExtractInput) {
    let last: unknown;
    for (const extractor of this.chain) {
      try {
        return await extractor.extract(input);
      } catch (err) {
        last = err;
        if (!(err instanceof ExtractorError) || err.kind !== "refused") throw err;
      }
    }
    throw last;
  }
}

/**
 * The extractor the pipeline uses, chosen by environment:
 *   TRANSLATION_PROVIDER        "anthropic" (default; the only one today)
 *   TRANSLATION_MODEL           primary model (default claude-opus-5-5)
 *   TRANSLATION_FALLBACK_MODEL  optional model to try when the primary refuses
 */
export function getExtractor(): DocumentExtractor {
  const provider = process.env.TRANSLATION_PROVIDER || "anthropic";
  if (provider !== "anthropic") {
    throw new Error(`unknown TRANSLATION_PROVIDER: ${provider}`);
  }
  const chain: DocumentExtractor[] = [new AnthropicExtractor()];
  const fallback = process.env.TRANSLATION_FALLBACK_MODEL;
  if (fallback) chain.push(new AnthropicExtractor(fallback));
  return chain.length === 1 ? chain[0] : new FallbackExtractor(chain);
}
