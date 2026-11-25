import type { Prices } from "./config";

/** Prompts above this many input tokens (fresh + cached) are billed at a premium. */
export const LONG_PROMPT_TOKENS = 100_000;
export const LONG_PROMPT_MULTIPLIER = 5;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/**
 * Cost of one model call in millionths of a US dollar. A price in dollars per million tokens is exactly millionths of a
 * dollar per token, so cost = tokens x price. When input + cache tokens go over 100K the whole call costs 5x.
 */
export function costMicros(u: TokenUsage, p: Prices): number {
  const base = u.inputTokens * p.input + u.outputTokens * p.output + u.cacheWriteTokens * p.cacheWrite + u.cacheReadTokens * p.cacheRead;
  const promptTokens = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
  return Math.round(promptTokens > LONG_PROMPT_TOKENS ? base * LONG_PROMPT_MULTIPLIER : base);
}

export const microsToUsd = (micros: number): number => micros / 1_000_000;
export const fmtUsd = (usd: number): string => (usd >= 100 ? `$${usd.toFixed(0)}` : `$${usd.toFixed(2)}`);
