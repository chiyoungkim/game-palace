import type { Token } from "./types";

export interface TokenGroup {
  key: string;
  tokens: Token[];
  /** first token: shown as the face of the stack */
  face: Token;
}

/** Everything that makes two tokens interchangeable on the table. Never mutates the token. */
export function groupKey(t: Token): string {
  return JSON.stringify([
    t.name, t.power, t.toughness, [...t.colors].sort(), t.abilities ?? "", t.imageUrl ?? "",
    t.isTapped, t.hasSummoningSickness, t.hasHaste, t.net,
    [...t.counters].map((c) => `${c.type}:${c.count}:${c.icon ?? ""}`).sort(),
    [...t.attachments].map((a) => `${a.name}:${a.effect}`).sort(),
  ]);
}

/** Identical tokens form stacks of `minStack` or more (everything else stays single). Order follows each group's first token. */
export function groupTokens(tokens: Token[], minStack: number): TokenGroup[] {
  const buckets = new Map<string, Token[]>();
  for (const t of tokens) {
    const k = groupKey(t);
    const arr = buckets.get(k);
    if (arr) arr.push(t);
    else buckets.set(k, [t]);
  }
  const out: TokenGroup[] = [];
  const seen = new Set<string>();
  for (const t of tokens) {
    const k = groupKey(t);
    const arr = buckets.get(k)!;
    if (arr.length >= minStack) {
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ key: `stack:${arr[0].id}`, tokens: arr, face: arr[0] });
    } else {
      out.push({ key: t.id, tokens: [t], face: t });
    }
  }
  return out;
}

export const ungrouped = (tokens: Token[]): TokenGroup[] => tokens.map((t) => ({ key: t.id, tokens: [t], face: t }));
