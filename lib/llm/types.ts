import { z } from "zod";

export const fitItemResultSchema = z.object({
  id: z.string().min(1),
  fit: z.enum(["fit", "no_fit"]),
  reason: z.string().min(1).max(200),
});

export const fitBatchResponseSchema = z.object({
  results: z.array(fitItemResultSchema),
});

export type FitItemResult = z.infer<typeof fitItemResultSchema>;

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmTextResponse {
  text: string;
  usage: LlmUsage;
  model: string;
}

export interface LlmJsonResponse<T> {
  data: T;
  usage: LlmUsage;
  model: string;
}

export interface LlmGenerateOptions {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  timeoutMs?: number;
  maxTokens?: number;
}

export interface LlmClient {
  readonly provider: string;
  readonly model: string;
  generateJson<T>(options: LlmGenerateOptions, schema: z.ZodType<T>): Promise<LlmJsonResponse<T>>;
}

export class LlmError extends Error {
  readonly status?: number;
  readonly retryable: boolean;

  constructor(message: string, opts?: { status?: number; retryable?: boolean; cause?: unknown }) {
    super(message);
    this.name = "LlmError";
    this.status = opts?.status;
    this.retryable = opts?.retryable ?? false;
    if (opts?.cause) {
      this.cause = opts.cause;
    }
  }
}
