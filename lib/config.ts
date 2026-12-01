import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  LLM_PROVIDER: z.enum(["openai", "gemini", "anthropic", "fake"]).default("openai"),
  LLM_API_KEY: z.string().default(""),
  LLM_MODEL: z.string().default("gpt-4o-mini"),
  COMPANY_FIT_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(25),
  TITLE_FIT_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(35),
  MAX_CONCURRENT_BATCHES: z.coerce.number().int().min(1).max(20).default(5),
  CRON_SECRET: z.string().default(""),
  NEXT_PUBLIC_APP_URL: z.string().default("http://localhost:3000"),
  MAX_CAMPAIGN_ROWS: z.coerce.number().int().min(100).max(500000).default(50000),
});

export type AppConfig = z.infer<typeof envSchema>;

export function getConfig(): AppConfig {
  return envSchema.parse({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
    LLM_PROVIDER: process.env.LLM_PROVIDER || "openai",
    LLM_API_KEY: process.env.LLM_API_KEY || "",
    LLM_MODEL: process.env.LLM_MODEL || "gpt-4o-mini",
    COMPANY_FIT_BATCH_SIZE: process.env.COMPANY_FIT_BATCH_SIZE || 25,
    TITLE_FIT_BATCH_SIZE: process.env.TITLE_FIT_BATCH_SIZE || 35,
    MAX_CONCURRENT_BATCHES: process.env.MAX_CONCURRENT_BATCHES || 5,
    CRON_SECRET: process.env.CRON_SECRET || "",
    NEXT_PUBLIC_APP_URL:
      process.env.NEXT_PUBLIC_APP_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000"),
    MAX_CAMPAIGN_ROWS: process.env.MAX_CAMPAIGN_ROWS || 50000,
  });
}

export function getPublicSettings() {
  const cfg = getConfig();
  return {
    llmProvider: cfg.LLM_PROVIDER,
    llmModel: cfg.LLM_MODEL,
    llmConfigured: cfg.LLM_PROVIDER === "fake" || Boolean(cfg.LLM_API_KEY),
    companyFitBatchSize: cfg.COMPANY_FIT_BATCH_SIZE,
    titleFitBatchSize: cfg.TITLE_FIT_BATCH_SIZE,
    maxConcurrentBatches: cfg.MAX_CONCURRENT_BATCHES,
    maxCampaignRows: cfg.MAX_CAMPAIGN_ROWS,
    appUrl: cfg.NEXT_PUBLIC_APP_URL,
  };
}
