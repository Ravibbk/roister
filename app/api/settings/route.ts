import { NextResponse } from "next/server";
import { getPublicSettings } from "@/lib/config";
import { getPool } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  let dbStatus: "connected" | "disconnected" = "disconnected";
  try {
    const pool = getPool();
    await pool.query("SELECT 1");
    dbStatus = "connected";
  } catch {
    dbStatus = "disconnected";
  }

  return NextResponse.json({
    dbStatus,
    ...getPublicSettings(),
  });
}
