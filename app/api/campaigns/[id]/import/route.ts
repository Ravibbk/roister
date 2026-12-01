import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { campaignFiles, campaigns } from "@/lib/db/schema";
import { triggerNextWorkerTick } from "@/lib/jobs/worker";
import { importChunkPayloadSchema, ingestImportChunk } from "@/lib/pipeline/import";
import { refreshCampaignStats } from "@/lib/pipeline/stats";

export const runtime = "nodejs";
export const maxDuration = 60;

const uuidSchema = z.string().uuid();

const completeImportSchema = z.object({
  action: z.literal("complete"),
  filename: z.string().min(1).max(255),
  byteSize: z.number().int().min(1),
  totalRows: z.number().int().min(0),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  try {
    const db = getDb();
    const [campaign] = await db
      .select({ id: campaigns.id, status: campaigns.status })
      .from(campaigns)
      .where(eq(campaigns.id, id))
      .limit(1);

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }

    const body: unknown = await request.json();

    // Check if this is the final "complete" signal after all chunks
    const completeParsed = completeImportSchema.safeParse(body);
    if (completeParsed.success) {
      await db.insert(campaignFiles).values({
        campaignId: id,
        kind: "leads_csv",
        filename: completeParsed.data.filename,
        storageKey: `campaigns/${id}/leads.csv`,
        mimeType: "text/csv",
        byteSize: completeParsed.data.byteSize,
        rowCount: completeParsed.data.totalRows,
      });

      const stats = await refreshCampaignStats(id);

      await db
        .update(campaigns)
        .set({
          status: "UPLOADED",
          currentStage: "clean",
          startedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, id));

      // Kick off the durable worker asynchronously
      void triggerNextWorkerTick(id);

      return NextResponse.json({
        ok: true,
        status: "UPLOADED",
        stats,
      });
    }

    const chunkParsed = importChunkPayloadSchema.safeParse(body);
    if (!chunkParsed.success) {
      return NextResponse.json(
        { error: chunkParsed.error.issues[0]?.message ?? "Invalid CSV chunk payload." },
        { status: 400 },
      );
    }

    const res = await ingestImportChunk(id, chunkParsed.data);
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to ingest CSV chunk.",
      },
      { status: 400 },
    );
  }
}
