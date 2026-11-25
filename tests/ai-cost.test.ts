import { describe, expect, it } from "vitest";
import { DEFAULT_PRICES, aiConfig, aiEnabled, fakeModelEnabled } from "@/lib/ai/config";
import { LONG_PROMPT_TOKENS, costMicros, fmtUsd } from "@/lib/ai/cost";
import { getModelClient } from "@/lib/ai/model";
import { parseTagReply } from "@/lib/ai/autotag";

const P = DEFAULT_PRICES;
const z = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe("AI cost math (Haiku 5.5 list prices, dollars per million tokens = micro-dollars per token)", () => {
  it("defaults", () => {
    expect(P).toEqual({ input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 });
    const c = aiConfig({});
    expect(c).toMatchObject({ model: "claude-haiku-5-5", budgetUsd: 10, apiKey: null });
  });
  it("each kind of token costs its list price (up to the 100K threshold)", () => {
    expect(costMicros({ ...z, inputTokens: 100_000 }, P)).toBe(10_000); // $0.01
    expect(costMicros({ ...z, outputTokens: 1_000_000 }, P)).toBe(500_000); // output does not count toward the prompt size
    expect(costMicros({ ...z, cacheWriteTokens: 100_000 }, P)).toBe(12_500);
    expect(costMicros({ ...z, cacheReadTokens: 100_000 }, P)).toBe(1_000);
    expect(costMicros({ ...z, inputTokens: 1_000_000 }, P)).toBe(500_000); // 1M prompt tokens is over 100K: $0.10 x 5
  });
  it("a typical request", () => {
    // 2,000 fresh + 6,000 cached read + 1,000 cache write in, 300 out
    const u = { inputTokens: 2000, outputTokens: 300, cacheReadTokens: 6000, cacheWriteTokens: 1000 };
    expect(costMicros(u, P)).toBe(Math.round(2000 * 0.1 + 300 * 0.5 + 6000 * 0.01 + 1000 * 0.125));
  });
  it("up to and including 100K prompt tokens is the normal price; over 100K is 5x for the whole call", () => {
    const at = { inputTokens: 40_000, outputTokens: 1000, cacheReadTokens: 50_000, cacheWriteTokens: 10_000 };
    expect(at.inputTokens + at.cacheReadTokens + at.cacheWriteTokens).toBe(LONG_PROMPT_TOKENS);
    const normal = 40_000 * 0.1 + 1000 * 0.5 + 50_000 * 0.01 + 10_000 * 0.125;
    expect(costMicros(at, P)).toBe(Math.round(normal));
    const over = { ...at, inputTokens: 40_001 };
    expect(costMicros(over, P)).toBe(Math.round((normal + 0.1) * 5));
    // input + cache tokens together decide it, not input alone
    const cacheOnly = { ...z, inputTokens: 100, cacheReadTokens: 100_000 };
    expect(costMicros(cacheOnly, P)).toBe(Math.round((100 * 0.1 + 100_000 * 0.01) * 5));
  });
  it("env overrides prices, model and budget; junk falls back to the defaults", () => {
    const c = aiConfig({ AI_MODEL: " claude-x ", AI_MONTHLY_BUDGET_USD: "25.5", AI_PRICE_INPUT_PER_MTOK: "1", AI_PRICE_OUTPUT_PER_MTOK: "nope", AI_PRICE_CACHE_READ_PER_MTOK: "-3", ANTHROPIC_API_KEY: " k " });
    expect(c).toMatchObject({ model: "claude-x", budgetUsd: 25.5, apiKey: "k", prices: { input: 1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 } });
    expect(costMicros({ ...z, inputTokens: 10 }, c.prices)).toBe(10);
    expect(aiConfig({ AI_MONTHLY_BUDGET_USD: "0" }).budgetUsd).toBe(0);
  });
  it("formats dollars", () => {
    expect(fmtUsd(0)).toBe("$0.00");
    expect(fmtUsd(3.456)).toBe("$3.46");
  });
});

describe("the fake model can never run in production or on Vercel", () => {
  const on = { AI_FAKE_MODEL: "1", NODE_ENV: "development" };
  it("is on only for AI_FAKE_MODEL=1 outside production and Vercel", () => {
    expect(fakeModelEnabled(on)).toBe(true);
    expect(fakeModelEnabled({ ...on, NODE_ENV: "test" })).toBe(true);
    expect(fakeModelEnabled({ AI_FAKE_MODEL: "1", NODE_ENV: "production" })).toBe(false);
    expect(fakeModelEnabled({ ...on, VERCEL: "1" })).toBe(false);
    expect(fakeModelEnabled({ ...on, VERCEL_ENV: "production" })).toBe(false);
    expect(fakeModelEnabled({ ...on, VERCEL_ENV: "preview" })).toBe(false);
    expect(fakeModelEnabled({ ...on, VERCEL_URL: "x.vercel.app" })).toBe(false);
    expect(fakeModelEnabled({ NODE_ENV: "development" })).toBe(false);
    expect(fakeModelEnabled({ ...on, AI_FAKE_MODEL: "true" })).toBe(false);
  });
  it("getModelClient: nothing without a key, the real client with one, never the fake in production", () => {
    expect(getModelClient({})).toBeNull();
    expect(aiEnabled({})).toBe(false);
    expect(aiEnabled({ ANTHROPIC_API_KEY: "sk-test" })).toBe(true);
    expect(getModelClient({ ANTHROPIC_API_KEY: "sk-test" })).not.toBeNull();
    expect(getModelClient({ AI_FAKE_MODEL: "1", NODE_ENV: "production" })).toBeNull();
    expect(getModelClient({ AI_FAKE_MODEL: "1", NODE_ENV: "production", VERCEL: "1" })).toBeNull();
    expect(getModelClient(on)).not.toBeNull();
  });
});

describe("auto-tag reply parsing", () => {
  it("accepts JSON with or without chatter and fences", () => {
    expect(parseTagReply('{"tags":["a","b"]}')).toEqual(["a", "b"]);
    expect(parseTagReply('Sure!\n```json\n{"tags":["x"]}\n```')).toEqual(["x"]);
    expect(parseTagReply("no json")).toEqual([]);
    expect(parseTagReply('{"tags":"nope"}')).toEqual([]);
    expect(parseTagReply('{"tags":[1,"ok",null]}')).toEqual(["ok"]);
  });
});
