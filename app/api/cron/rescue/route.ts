import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { getPool } from "@/lib/db";
import { triggerNextWorkerTick } from "@/lib/jobs/worker";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const cfg = getConfig();
  if (cfg.CRON_SECRET) {
    const auth = request.headers.get("authorization");
    if (auth !== `Bearer ${cfg.CRON_SECRET}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  try {
    const pool = getPool();
    // Pick up stalled active campaigns oldest-first so concurrent campaigns do not starve
    const { rows } = await pool.query<{ id: string }>(
      `
      SELECT id
      FROM campaigns
      WHERE status IN ('UPLOADED','PREPROCESSING','PROMPT_READY','COMPANY_FIT','TITLE_FIT','POST_PROCESSING')
        AND updated_at < NOW() - INTERVAL '45 seconds'
      ORDER BY updated_at ASC
      LIMIT 5
      `,
    );

    for (const row of rows) {
      await triggerNextWorkerTick(row.id);
    }

    logger.info("cron_rescue_tick", { count: rows.length });
    return NextResponse.json({ ok: true, rescuedCount: rows.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Cron rescue failed." },
      { status: 500 },
    );
  }
}
