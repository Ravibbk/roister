import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, getPool } from "@/lib/db";
import {
  campaignFiles,
  campaigns,
  campaignStats,
  icpDocuments,
  processingErrors,
  promptVersions,
} from "@/lib/db/schema";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid();

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  try {
    const db = getDb();
    const pool = getPool();

    const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }

    const [stats] = await db
      .select()
      .from(campaignStats)
      .where(eq(campaignStats.campaignId, id))
      .limit(1);

    const [icpDoc] = await db
      .select({
        filename: icpDocuments.filename,
        byteSize: icpDocuments.byteSize,
        extractedText: icpDocuments.extractedText,
        settings: icpDocuments.settings,
        createdAt: icpDocuments.createdAt,
      })
      .from(icpDocuments)
      .where(eq(icpDocuments.campaignId, id))
      .limit(1);

    const files = await db
      .select({
        id: campaignFiles.id,
        kind: campaignFiles.kind,
        filename: campaignFiles.filename,
        mimeType: campaignFiles.mimeType,
        byteSize: campaignFiles.byteSize,
        rowCount: campaignFiles.rowCount,
        createdAt: campaignFiles.createdAt,
      })
      .from(campaignFiles)
      .where(eq(campaignFiles.campaignId, id));

    const prompts = await db
      .select()
      .from(promptVersions)
      .where(eq(promptVersions.campaignId, id))
      .orderBy(desc(promptVersions.version));

    const batchCountsRes = await pool.query<{
      stage: string;
      total: number;
      completed: number;
      failed: number;
    }>(
      `
      SELECT
        stage,
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
      FROM processing_batches
      WHERE campaign_id = $1
      GROUP BY stage
      `,
      [id],
    );

    const recentProcessingErrors = await db
      .select()
      .from(processingErrors)
      .where(eq(processingErrors.campaignId, id))
      .orderBy(desc(processingErrors.createdAt))
      .limit(25);

    const evalPromptRes = await pool.query<{
      company_version: number | null;
      title_version: number | null;
    }>(
      `
      SELECT
        MAX(company_fit_prompt_version)::int AS company_version,
        MAX(title_fit_prompt_version)::int AS title_version
      FROM leads
      WHERE campaign_id = $1
        AND (company_fit_prompt_version IS NOT NULL OR title_fit_prompt_version IS NOT NULL)
      `,
      [id],
    );

    return NextResponse.json({
      campaign,
      stats: stats ?? null,
      icpDocument: icpDoc ?? null,
      files,
      prompts,
      evaluatedPromptVersions: {
        companyFit: evalPromptRes.rows[0]?.company_version ?? null,
        titleFit: evalPromptRes.rows[0]?.title_version ?? null,
      },
      batchProgress: batchCountsRes.rows,
      recentProcessingErrors,
    });
  } catch {
    return NextResponse.json({ error: "Failed to load campaign details." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  try {
    const db = getDb();
    const deleted = await db
      .delete(campaigns)
      .where(eq(campaigns.id, id))
      .returning({ id: campaigns.id });

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Failed to delete campaign." }, { status: 500 });
  }
}
