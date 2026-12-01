import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { campaigns } from "@/lib/db/schema";
import { hasJsonContract, savePromptVersion } from "@/lib/pipeline/prompts";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid();

const updatePromptSchema = z.object({
  kind: z.enum(["company_fit", "title_fit"]).optional(),
  body: z.string().min(20).max(20000).optional(),
  restoreGenerated: z.boolean().optional(),
  icpSettings: z
    .object({
      segmentName: z.string().min(1),
      industry: z.string().min(1),
      niche: z.string().min(1),
      subNiche: z.string().min(1),
      headcountMin: z.number().int().min(1),
      headcountMax: z.number().int().min(1),
      allowedRegions: z.array(z.string().min(1)).min(1),
      primaryTitles: z.array(z.string()),
      secondaryTitles: z.array(z.string()),
    })
    .optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  try {
    const raw: unknown = await request.json();
    const parsed = updatePromptSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid prompt update payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    if (parsed.data.icpSettings) {
      await db
        .update(campaigns)
        .set({ icpSettings: parsed.data.icpSettings, updatedAt: new Date() })
        .where(eq(campaigns.id, id));
    }

    if (parsed.data.kind) {
      const result = await savePromptVersion({
        campaignId: id,
        kind: parsed.data.kind,
        body: parsed.data.body ?? "",
        restoreGenerated: parsed.data.restoreGenerated,
      });

      return NextResponse.json({
        ok: true,
        ...result,
        missingJsonContractWarning: !hasJsonContract(result.body),
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save prompt." },
      { status: 500 },
    );
  }
}
