import type { Token } from "./types";

export const isCreature = (t: Pick<Token, "power" | "toughness">) => t.power !== null && t.toughness !== null;
export const currentPower = (t: Token) => (t.power ?? 0) + t.net;
export const currentToughness = (t: Token) => (t.toughness ?? 0) + t.net;
/** State-based action: a creature with toughness 0 or less dies. */
export const isDying = (t: Token) => isCreature(t) && currentToughness(t) <= 0;
export const isModified = (t: Token) => isCreature(t) && t.net !== 0;
