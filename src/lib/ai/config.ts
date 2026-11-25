/** AI settings, all from the environment (documented in .env.example and the README). */

export interface Prices {
  /** US dollars per million tokens (which equals millionths of a dollar per token) */
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

/** Claude Haiku 5.5 list prices for prompts up to 100K tokens. */
export const DEFAULT_PRICES: Prices = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 };
export const DEFAULT_MODEL = "claude-haiku-5-5";
export const DEFAULT_BUDGET_USD = 10;

const num = (raw: string | undefined, fallback: number): number => {
  const n = raw == null || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export interface AiConfig {
  apiKey: string | null;
  model: string;
  budgetUsd: number;
  prices: Prices;
}

export function aiConfig(env: Record<string, string | undefined> = process.env): AiConfig {
  return {
    apiKey: env.ANTHROPIC_API_KEY?.trim() || null,
    model: env.AI_MODEL?.trim() || DEFAULT_MODEL,
    budgetUsd: num(env.AI_MONTHLY_BUDGET_USD, DEFAULT_BUDGET_USD),
    prices: {
      input: num(env.AI_PRICE_INPUT ?? env.AI_PRICE_INPUT_PER_MTOK, DEFAULT_PRICES.input),
      output: num(env.AI_PRICE_OUTPUT ?? env.AI_PRICE_OUTPUT_PER_MTOK, DEFAULT_PRICES.output),
      cacheWrite: num(env.AI_PRICE_CACHE_WRITE ?? env.AI_PRICE_CACHE_WRITE_PER_MTOK, DEFAULT_PRICES.cacheWrite),
      cacheRead: num(env.AI_PRICE_CACHE_READ ?? env.AI_PRICE_CACHE_READ_PER_MTOK, DEFAULT_PRICES.cacheRead),
    },
  };
}

/**
 * The scripted fake model is for local development and tests only: never in a production build (NODE_ENV=production)
 * and never on Vercel, whatever AI_FAKE_MODEL says.
 */
export function fakeModelEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AI_FAKE_MODEL === "1" && env.NODE_ENV !== "production" && !env.VERCEL && !env.VERCEL_ENV && !env.VERCEL_URL;
}

/** True when the assistant and auto-tag can run (a real key, or the dev-only fake model). */
export const aiEnabled = (env: Record<string, string | undefined> = process.env): boolean => !!aiConfig(env).apiKey || fakeModelEnabled(env);
