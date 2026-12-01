import { NextResponse } from "next/server";
import { getPublicSettings } from "@/lib/config";
import { getPool } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  try {
    const pool = getPool();
    await pool.query("SELECT 1");
    return NextResponse.json({
      ok: true,
      db: "connected",
      settings: getPublicSettings(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        db: "disconnected",
        error: err instanceof Error ? err.message : "Database connection failed",
      },
      { status: 503 },
    );
  }
}
