export type Color = "W" | "U" | "B" | "R" | "G" | "C";
export const COLORS: Color[] = ["W", "U", "B", "R", "G", "C"];
export const COLOR_NAME: Record<Color, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green", C: "Colorless" };

/** Built-in counter kinds. "+1/+1" and "-1/-1" cancel each other and live in `Token.net`; the rest are listed in `Token.counters`. */
export const BUILTIN_COUNTERS = [
  { type: "+1/+1", icon: "⬆", color: "green" },
  { type: "-1/-1", icon: "⬇", color: "red" },
  { type: "loyalty", icon: "⚡", color: "purple" },
  { type: "charge", icon: "🔋", color: "blue" },
  { type: "energy", icon: "Ⓔ", color: "yellow" },
  { type: "poison", icon: "☠", color: "purple" },
  { type: "treasure", icon: "💰", color: "amber" },
  { type: "food", icon: "🍖", color: "green" },
] as const;
export const PLUS = "+1/+1";
export const MINUS = "-1/-1";

export interface Attachment {
  id: string;
  name: string;
  effect: string;
  imageUrl?: string;
}
export interface Counter {
  type: string;
  count: number;
  icon?: string;
}
export interface Token {
  id: string;
  name: string;
  power: number | null;
  toughness: number | null;
  colors: Color[];
  abilities?: string;
  /** art chosen explicitly (custom token / template); otherwise art is looked up by name when drawn */
  imageUrl?: string;
  isTapped: boolean;
  hasSummoningSickness: boolean;
  hasHaste: boolean;
  /** net +1/+1 counters: positive = +1/+1 counters, negative = -1/-1 counters */
  net: number;
  counters: Counter[];
  attachments: Attachment[];
  createdAt: number;
}
export interface TokenTemplate {
  id: string;
  name: string;
  power: number | null;
  toughness: number | null;
  colors: Color[];
  abilities?: string;
  imageUrl?: string;
  hasHaste?: boolean;
}
export interface BoardState {
  tokens: Token[];
  graveyard: Token[];
}
export interface CounterType { type: string; icon: string; color: string }
export type CardSize = "small" | "medium" | "large";
export interface Settings { autoStack: boolean; minStackSize: number; cardSize: CardSize }

export const preset = (name: string, power: number | null, toughness: number | null, colors: Color[]): TokenTemplate => ({ id: `preset:${name}`, name, power, toughness, colors });
export const COMMON_TOKENS: TokenTemplate[] = [
  preset("1/1 Soldier", 1, 1, ["W"]),
  preset("1/1 Goblin", 1, 1, ["R"]),
  preset("2/2 Zombie", 2, 2, ["B"]),
  preset("3/3 Beast", 3, 3, ["G"]),
  preset("1/1 Saproling", 1, 1, ["G"]),
  preset("Treasure", null, null, []),
  preset("Food", null, null, []),
];

export const LIMITS = {
  maxTokens: 300,
  maxQuantity: 99,
  maxCounter: 999,
  maxGraveyard: 40,
  maxAttachments: 10,
  maxName: 60,
  maxText: 500,
  maxBoards: 20,
  maxTemplates: 60,
  maxCounterTypes: 40,
};
