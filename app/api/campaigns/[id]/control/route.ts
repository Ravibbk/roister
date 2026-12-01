import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, getPool } from "@/lib/db";
import { campaigns } from "@/lib/db/schema";
import { prepareRerunFit, prepareRetryFailed, triggerNextWorkerTick } from "@/lib/jobs/worker";

export const runtime = "nodejs";
export const maxDuration = 60;

const uuidSchema = z.string().uuid();
const controlSchema = z.object({
  action: z.enum(["pause", "resume", "stop", "rerun_fit", "retry_failed"]),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  try {
    const body: unknown = await request.json();
    const parsed = controlSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid control action." }, { status: 400 });
    }

    const db = getDb();
    const pool = getPool();
    const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }

    const { action } = parsed.data;

    if (action === "pause" || action === "stop") {
      // Check whether any batch currently holds an active lease
      const activeLeaseRes = await pool.query<{ cnt: number }>(
        `
        SELECT COUNT(*)::int AS cnt
        FROM processing_batches
        WHERE campaign_id = $1
          AND status = 'running'
          AND locked_until > NOW()
        `,
        [id],
      );
      const hasActiveLease = (activeLeaseRes.rows[0]?.cnt ?? 0) > 0;

      if (hasActiveLease) {
        await db
          .update(campaigns)
          .set({
            pauseRequested: action === "pause",
            stopRequested: action === "stop",
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, id));
      } else {
        await db
          .update(campaigns)
          .set({
            status: "PAUSED",
            pauseRequested: false,
            stopRequested: false,
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, id));
      }

      return NextResponse.json({ ok: true, action, immediatePause: !hasActiveLease });
    }

    if (action === "resume") {
      const stageToStatus: Record<string, (typeof campaigns.$inferSelect)["status"]> = {
        import: "UPLOADED",
        clean: "PREPROCESSING",
        company_fit: "COMPANY_FIT",
        title_fit: "TITLE_FIT",
        finalize: "POST_PROCESSING",
      };
      const nextStatus = stageToStatus[campaign.currentStage] ?? "PREPROCESSING";

      await db
        .update(campaigns)
        .set({
          status: nextStatus,
          pauseRequested: false,
          stopRequested: false,
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, id));

      // Clear any stale running leases so batches resume immediately
      await pool.query(
        `UPDATE processing_batches SET status = 'pending', locked_until = NULL WHERE campaign_id = $1 AND status = 'running'`,
        [id],
      );

      void triggerNextWorkerTick(id);
      return NextResponse.json({ ok: true, status: nextStatus });
    }

    if (action === "rerun_fit") {
      await prepareRerunFit(id);
      void triggerNextWorkerTick(id);
      return NextResponse.json({ ok: true, status: "COMPANY_FIT" });
    }

    if (action === "retry_failed") {
      const res = await prepareRetryFailed(id);
      void triggerNextWorkerTick(id);
      return NextResponse.json({ ok: true, ...res });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Control request failed." },
      { status: 500 },
    );
  }
}
