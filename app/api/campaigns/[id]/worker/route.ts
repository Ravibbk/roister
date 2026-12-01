import { NextResponse } from "next/server";
import { z } from "zod";
import { runWorkerTick, triggerNextWorkerTick } from "@/lib/jobs/worker";

export const runtime = "nodejs";
export const maxDuration = 60;

const uuidSchema = z.string().uuid();

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  try {
    const result = await runWorkerTick(id);
    if (result.shouldContinue) {
      await triggerNextWorkerTick(id);
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Worker tick failed." },
      { status: 500 },
    );
  }
}
