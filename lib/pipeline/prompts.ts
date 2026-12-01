import { and, desc, eq } from "drizzle-orm";
import { getDb, getPool } from "@/lib/db";
import { campaigns, icpDocuments, promptVersions, type IcpSettings } from "@/lib/db/schema";
import { createLlmClient } from "@/lib/llm/client";
import type { LlmClient } from "@/lib/llm/types";
import { logger } from "@/lib/logger";
import {
  buildPromptGenerationUserMessage,
  extractSettingsHeuristically,
  generatedPromptsSchema,
} from "@/lib/prompts/meta";

export function hasJsonContract(promptBody: string): boolean {
  const lower = promptBody.toLowerCase();
  return (
    lower.includes("json") &&
    lower.includes("fit") &&
    lower.includes("no_fit") &&
    lower.includes("reason")
  );
}

export async function generateCampaignPrompts(
  campaignId: string,
  llmClient?: LlmClient,
): Promise<{
  companyPromptVersion: number;
  titlePromptVersion: number;
  settings: IcpSettings;
}> {
  const startedAt = Date.now();
  const db = getDb();
  const pool = getPool();

  const existing = await db
    .select({
      kind: promptVersions.kind,
      version: promptVersions.version,
      isActive: promptVersions.isActive,
    })
    .from(promptVersions)
    .where(and(eq(promptVersions.campaignId, campaignId), eq(promptVersions.isActive, true)));

  const activeCompany = existing.find((p) => p.kind === "company_fit");
  const activeTitle = existing.find((p) => p.kind === "title_fit");

  const [campaign] = await db
    .select({ icpSettings: campaigns.icpSettings })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);

  if (activeCompany && activeTitle && campaign?.icpSettings) {
    return {
      companyPromptVersion: activeCompany.version,
      titlePromptVersion: activeTitle.version,
      settings: campaign.icpSettings,
    };
  }

  const [doc] = await db
    .select()
    .from(icpDocuments)
    .where(eq(icpDocuments.campaignId, campaignId))
    .limit(1);

  if (!doc) {
    throw new Error("ICP document not found for campaign");
  }

  const client = llmClient ?? createLlmClient();
  const response = await client.generateJson(
    {
      systemPrompt:
        "You are an expert B2B sales operations prompt engineer. Return a valid JSON object matching the requested schema.",
      userPrompt: buildPromptGenerationUserMessage(doc.extractedText),
      temperature: 0,
      timeoutMs: 45_000,
    },
    generatedPromptsSchema,
  );

  const settings: IcpSettings =
    response.data.settings ?? extractSettingsHeuristically(doc.extractedText);

  await db
    .insert(promptVersions)
    .values([
      {
        campaignId,
        kind: "company_fit",
        version: 1,
        body: response.data.companyFitPrompt,
        generatedBody: response.data.companyFitPrompt,
        isEdited: false,
        isActive: true,
      },
      {
        campaignId,
        kind: "title_fit",
        version: 1,
        body: response.data.titleFitPrompt,
        generatedBody: response.data.titleFitPrompt,
        isEdited: false,
        isActive: true,
      },
    ])
    .onConflictDoNothing();

  await db.update(icpDocuments).set({ settings }).where(eq(icpDocuments.campaignId, campaignId));

  await pool.query(
    `
    UPDATE campaigns
    SET
      icp_settings = $2::jsonb,
      active_company_prompt_version = 1,
      active_title_prompt_version = 1,
      total_llm_calls = total_llm_calls + 1,
      total_prompt_tokens = total_prompt_tokens + $3,
      total_completion_tokens = total_completion_tokens + $4,
      updated_at = NOW()
    WHERE id = $1
    `,
    [
      campaignId,
      JSON.stringify(settings),
      response.usage.promptTokens,
      response.usage.completionTokens,
    ],
  );

  logger.info("prompts_generated", {
    campaignId,
    stage: "prompt_generation",
    durationMs: Date.now() - startedAt,
    model: response.model,
    promptTokens: response.usage.promptTokens,
    completionTokens: response.usage.completionTokens,
  });

  return {
    companyPromptVersion: 1,
    titlePromptVersion: 1,
    settings,
  };
}

export async function savePromptVersion(params: {
  campaignId: string;
  kind: "company_fit" | "title_fit";
  body: string;
  restoreGenerated?: boolean;
}): Promise<{ version: number; body: string; isEdited: boolean }> {
  const db = getDb();
  const latestRows = await db
    .select()
    .from(promptVersions)
    .where(
      and(eq(promptVersions.campaignId, params.campaignId), eq(promptVersions.kind, params.kind)),
    )
    .orderBy(desc(promptVersions.version))
    .limit(1);

  const latest = latestRows[0];
  if (!latest) {
    throw new Error(`No existing ${params.kind} prompt found for campaign`);
  }

  const nextVersion = latest.version + 1;
  const nextBody = params.restoreGenerated ? latest.generatedBody : params.body;
  const isEdited = !params.restoreGenerated && nextBody.trim() !== latest.generatedBody.trim();

  await db
    .update(promptVersions)
    .set({ isActive: false })
    .where(
      and(eq(promptVersions.campaignId, params.campaignId), eq(promptVersions.kind, params.kind)),
    );

  await db.insert(promptVersions).values({
    campaignId: params.campaignId,
    kind: params.kind,
    version: nextVersion,
    body: nextBody,
    generatedBody: latest.generatedBody,
    isEdited,
    isActive: true,
  });

  await db
    .update(campaigns)
    .set(
      params.kind === "company_fit"
        ? { activeCompanyPromptVersion: nextVersion, updatedAt: new Date() }
        : { activeTitlePromptVersion: nextVersion, updatedAt: new Date() },
    )
    .where(eq(campaigns.id, params.campaignId));

  return { version: nextVersion, body: nextBody, isEdited };
}
