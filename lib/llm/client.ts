import { z } from "zod";
import { getConfig } from "@/lib/config";
import { logger } from "@/lib/logger";
import {
  LlmError,
  type LlmClient,
  type LlmGenerateOptions,
  type LlmJsonResponse,
  type LlmUsage,
} from "./types";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_HTTP_RETRIES = 4;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function backoffWithJitter(attempt: number, status?: number): number {
  const isCapacityOrRate = status === 429 || status === 503;
  const base = isCapacityOrRate
    ? Math.min(30_000, 4_000 * Math.pow(2, attempt))
    : Math.min(8_000, 600 * Math.pow(2, attempt));
  const jitter = Math.floor(Math.random() * 800);
  return base + jitter;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("```")) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }
  return trimmed;
}

function parseJsonSafe(raw: string): unknown {
  const stripped = stripJsonCodeFences(raw);
  try {
    return JSON.parse(stripped);
  } catch {
    const firstBrace = stripped.indexOf("{");
    const lastBrace = stripped.lastIndexOf("}");
    const firstBracket = stripped.indexOf("[");
    const lastBracket = stripped.lastIndexOf("]");

    const hasObj = firstBrace !== -1 && lastBrace > firstBrace;
    const hasArr = firstBracket !== -1 && lastBracket > firstBracket;

    if (hasArr && (!hasObj || firstBracket < firstBrace)) {
      return JSON.parse(stripped.slice(firstBracket, lastBracket + 1));
    }
    if (hasObj) {
      return JSON.parse(stripped.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Model response was not valid JSON");
  }
}

async function withRetries<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_HTTP_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const retryable = err instanceof LlmError ? err.retryable : false;
      if (!retryable || attempt === MAX_HTTP_RETRIES) {
        throw err;
      }
      const status = err instanceof LlmError ? err.status : undefined;
      const delay = backoffWithJitter(attempt, status);
      logger.warn("llm_retry", { attempt: attempt + 1, delayMs: delay, status });
      await sleep(delay);
    }
  }
  throw lastError;
}

class OpenAiCompatibleClient implements LlmClient {
  readonly provider: string;
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(opts: { provider: string; model: string; apiKey: string; baseUrl?: string }) {
    this.provider = opts.provider;
    this.model = opts.model;
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl ?? "https://api.openai.com/v1";
  }

  async generateJson<T>(
    options: LlmGenerateOptions,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<LlmJsonResponse<T>> {
    if (!this.apiKey) {
      throw new LlmError("LLM_API_KEY is not configured", { retryable: false });
    }

    const rawResult = await withRetries(async () => {
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: options.temperature ?? 0,
          max_tokens: options.maxTokens ?? 4096,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: options.systemPrompt },
            { role: "user", content: options.userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });

      if (!res.ok) {
        const retryable = res.status === 429 || res.status >= 500;
        const bodyText = await res.text().catch(() => "");
        throw new LlmError(`LLM HTTP ${res.status}: ${bodyText.slice(0, 200)}`, {
          status: res.status,
          retryable,
        });
      }

      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      const content = json.choices?.[0]?.message?.content ?? "";
      const usage: LlmUsage = {
        promptTokens: json.usage?.prompt_tokens ?? 0,
        completionTokens: json.usage?.completion_tokens ?? 0,
      };
      return { content, usage };
    });

    const parsed = parseJsonSafe(rawResult.content);
    const validated = schema.parse(parsed);
    return { data: validated, usage: rawResult.usage, model: this.model };
  }
}

class GeminiClient implements LlmClient {
  readonly provider = "gemini";
  readonly model: string;
  private readonly apiKey: string;

  constructor(opts: { model: string; apiKey: string }) {
    this.model = opts.model;
    this.apiKey = opts.apiKey;
  }

  async generateJson<T>(
    options: LlmGenerateOptions,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<LlmJsonResponse<T>> {
    if (!this.apiKey) {
      throw new LlmError("LLM_API_KEY is not configured", { retryable: false });
    }

    const rawResult = await withRetries(async () => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: options.systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: options.userPrompt }] }],
          generationConfig: {
            temperature: options.temperature ?? 0,
            maxOutputTokens: options.maxTokens ?? 8192,
            responseMimeType: "application/json",
            ...(this.model.startsWith("gemini-2.5")
              ? { thinkingConfig: { thinkingBudget: 0 } }
              : {}),
          },
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        const isDailyQuota =
          res.status === 429 &&
          (bodyText.includes("PerDay") || bodyText.includes("requests per day"));
        const retryable = (res.status === 429 && !isDailyQuota) || res.status >= 500;
        throw new LlmError(`Gemini HTTP ${res.status}: ${bodyText.slice(0, 200)}`, {
          status: res.status,
          retryable,
        });
      }

      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };

      const content = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      const usage: LlmUsage = {
        promptTokens: json.usageMetadata?.promptTokenCount ?? 0,
        completionTokens: json.usageMetadata?.candidatesTokenCount ?? 0,
      };
      return { content, usage };
    });

    const parsed = parseJsonSafe(rawResult.content);
    const validated = schema.parse(parsed);
    return { data: validated, usage: rawResult.usage, model: this.model };
  }
}

class AnthropicClient implements LlmClient {
  readonly provider = "anthropic";
  readonly model: string;
  private readonly apiKey: string;

  constructor(opts: { model: string; apiKey: string }) {
    this.model = opts.model;
    this.apiKey = opts.apiKey;
  }

  async generateJson<T>(
    options: LlmGenerateOptions,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<LlmJsonResponse<T>> {
    if (!this.apiKey) {
      throw new LlmError("LLM_API_KEY is not configured", { retryable: false });
    }

    const rawResult = await withRetries(async () => {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: this.model,
          temperature: options.temperature ?? 0,
          max_tokens: options.maxTokens ?? 4096,
          system: options.systemPrompt,
          messages: [{ role: "user", content: options.userPrompt }],
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });

      if (!res.ok) {
        const retryable = res.status === 429 || res.status >= 500;
        const bodyText = await res.text().catch(() => "");
        throw new LlmError(`Anthropic HTTP ${res.status}: ${bodyText.slice(0, 200)}`, {
          status: res.status,
          retryable,
        });
      }

      const json = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };

      const content = json.content?.map((c) => c.text ?? "").join("") ?? "";
      const usage: LlmUsage = {
        promptTokens: json.usage?.input_tokens ?? 0,
        completionTokens: json.usage?.output_tokens ?? 0,
      };
      return { content, usage };
    });

    const parsed = parseJsonSafe(rawResult.content);
    const validated = schema.parse(parsed);
    return { data: validated, usage: rawResult.usage, model: this.model };
  }
}

export type FakeClassifierFn = (options: LlmGenerateOptions) => unknown;

export class FakeLlmClient implements LlmClient {
  readonly provider = "fake";
  readonly model = "fake-classifier-v1";
  private readonly handler: FakeClassifierFn;
  calls = 0;

  constructor(handler: FakeClassifierFn) {
    this.handler = handler;
  }

  async generateJson<T>(
    options: LlmGenerateOptions,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<LlmJsonResponse<T>> {
    this.calls++;
    const raw = this.handler(options);
    const validated = schema.parse(raw);
    return {
      data: validated,
      usage: { promptTokens: 100, completionTokens: 40 },
      model: this.model,
    };
  }
}

export function createLlmClient(): LlmClient {
  const cfg = getConfig();
  switch (cfg.LLM_PROVIDER) {
    case "gemini":
      return new GeminiClient({ model: cfg.LLM_MODEL, apiKey: cfg.LLM_API_KEY });
    case "anthropic":
      return new AnthropicClient({ model: cfg.LLM_MODEL, apiKey: cfg.LLM_API_KEY });
    case "openai":
      return new OpenAiCompatibleClient({
        provider: "openai",
        model: cfg.LLM_MODEL,
        apiKey: cfg.LLM_API_KEY,
      });
    case "fake":
      return new FakeLlmClient(() => {
        throw new LlmError("FakeLlmClient requires an explicit handler in tests", {
          retryable: false,
        });
      });
  }
}
