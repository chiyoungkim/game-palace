import Anthropic from "@anthropic-ai/sdk";
import { aiConfig, fakeModelEnabled } from "./config";
import type { TokenUsage } from "./cost";
import { fakeModel } from "./fake-model";

/** The slice of the Anthropic Messages API the app uses. Everything else is injectable so tests never call the network. */
export type TextBlock = { type: "text"; text: string; cache_control?: { type: "ephemeral" } };
export type ToolUseBlock = { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };
export type ToolResultBlock = { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
export type ContentBlock = TextBlock | ToolUseBlock | ToolResultBlock;
export interface ModelMessage { role: "user" | "assistant"; content: ContentBlock[] }
export interface ModelTool { name: string; description: string; input_schema: Record<string, unknown>; cache_control?: { type: "ephemeral" } }
export interface ModelParams {
  model: string;
  max_tokens: number;
  system: TextBlock[];
  tools: ModelTool[];
  messages: ModelMessage[];
}
export interface ModelResponse { content: (TextBlock | ToolUseBlock)[]; stopReason: string | null; usage: TokenUsage }

export interface ModelClient {
  /** One model call. `onText` receives text as it streams. */
  respond(params: ModelParams, onText?: (t: string) => void): Promise<ModelResponse>;
}

/** A model failure with something safe to show a person. */
export class ModelError extends Error {
  constructor(message: string, readonly userMessage: string, readonly status?: number) {
    super(message);
  }
}

export function anthropicClient(apiKey: string): ModelClient {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 55_000 });
  return {
    async respond(params, onText) {
      try {
        const stream = client.messages.stream(params as unknown as Anthropic.MessageCreateParamsNonStreaming);
        if (onText) stream.on("text", onText);
        const msg = await stream.finalMessage();
        const content = msg.content.flatMap((b): (TextBlock | ToolUseBlock)[] =>
          b.type === "text" ? [{ type: "text", text: b.text }] : b.type === "tool_use" ? [{ type: "tool_use", id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> }] : [],
        );
        const u = msg.usage;
        return { content, stopReason: msg.stop_reason, usage: { inputTokens: u.input_tokens, outputTokens: u.output_tokens, cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0 } };
      } catch (e) {
        throw toModelError(e);
      }
    },
  };
}

export function toModelError(e: unknown): ModelError {
  if (e instanceof ModelError) return e;
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : undefined;
  const msg = e instanceof Error ? e.message : String(e);
  if (status === 401 || status === 403) return new ModelError(`Anthropic rejected the API key (${status}): ${msg}`, "The house assistant isn't set up properly right now. The hosts have been told.", status);
  if (status === 429 || status === 529) return new ModelError(`Anthropic is rate limiting or overloaded (${status}): ${msg}`, "The house assistant is busy right now. Please try again in a minute.", status);
  if (status === 400 || status === 404) return new ModelError(`Anthropic rejected the request (${status}): ${msg}`, "The house assistant hit a snag. The hosts have been told.", status);
  return new ModelError(`Model call failed: ${msg}`, "The house assistant couldn't answer just now. Please try again.", status);
}

let override: ModelClient | null = null;
/** Tests inject a client here (null to clear). */
export function setModelClient(c: ModelClient | null) {
  override = c;
}

/** The client to use, or null when the assistant is not configured. */
export function getModelClient(env: Record<string, string | undefined> = process.env): ModelClient | null {
  if (override) return override;
  if (fakeModelEnabled(env)) return fakeModel();
  const key = aiConfig(env).apiKey;
  return key ? anthropicClient(key) : null;
}
