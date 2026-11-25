import type { ContentBlock, ModelMessage } from "@/lib/ai/model";

export const HISTORY_MESSAGES = 30;
/** Rough token estimate (characters / 3.5): good enough to keep a request far below the 100K-token premium tier. */
export const HISTORY_TOKEN_CAP = 60_000;
export const estimateTokens = (m: { content: unknown }) => Math.ceil(JSON.stringify(m.content).length / 3.5);

const isToolResultOnly = (m: ModelMessage) => m.content.some((b) => b.type === "tool_result");

/** The window must start at a plain user message: never at an assistant turn or a tool_result whose tool_use was cut off. */
function startAtUserText(msgs: ModelMessage[]): ModelMessage[] {
  let i = 0;
  while (i < msgs.length && !(msgs[i].role === "user" && !isToolResultOnly(msgs[i]))) i++;
  return msgs.slice(i);
}

/** Last ~30 messages, under ~60K estimated tokens, always starting on a user message so tool_use / tool_result pairs stay whole. */
export function trimHistory(all: ModelMessage[], maxMessages = HISTORY_MESSAGES, maxTokens = HISTORY_TOKEN_CAP): ModelMessage[] {
  let msgs = startAtUserText(all.slice(-maxMessages));
  if (!msgs.length) {
    // the window held only the tail of a long tool exchange: restart from the latest plain user message
    for (let i = all.length - 1; i >= 0; i--) if (all[i].role === "user" && !isToolResultOnly(all[i])) { msgs = startAtUserText(all.slice(i)); break; }
  }
  const total = (xs: ModelMessage[]) => xs.reduce((n, m) => n + estimateTokens(m), 0);
  while (msgs.length > 1 && total(msgs) > maxTokens) msgs = startAtUserText(msgs.slice(1));
  // a single enormous message (should not happen: input is capped) is truncated rather than sent whole
  if (msgs.length === 1 && total(msgs) > maxTokens) msgs = [{ ...msgs[0], content: msgs[0].content.map((b): ContentBlock => (b.type === "text" ? { ...b, text: b.text.slice(0, maxTokens * 3) } : b)) }];
  return msgs;
}
