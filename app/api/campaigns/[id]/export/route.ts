import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { campaigns } from "@/lib/db/schema";
import { createLeadsCsvStream, type ExportFilter } from "@/lib/pipeline/export";

export const runtime = "nodejs";
export const maxDuration = 60;

const uuidSchema = z.string().uuid();

const exportBodySchema = z.object({
  companyFit: z.string().optional(),
  titleFit: z.string().optional(),
  statusFilter: z.string().optional(),
  search: z.string().optional(),
  selectedIds: z.array(z.string().uuid()).optional(),
});

async function handleExport(campaignId: string, filter: ExportFilter) {
  const db = getDb();
  const [campaign] = await db
    .select({ id: campaigns.id, name: campaigns.name })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);

  if (!campaign) {
    return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  }

  const stream = createLeadsCsvStream({
    campaignId: campaign.id,
    campaignName: campaign.name,
    filter,
  });

  const safeFilename =
    campaign.name
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-|-$/g, "") || "leads";

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeFilename}-qualified-leads.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  const url = new URL(request.url);
  return handleExport(id, {
    companyFit: url.searchParams.get("companyFit") || undefined,
    titleFit: url.searchParams.get("titleFit") || undefined,
    statusFilter: url.searchParams.get("statusFilter") || undefined,
    search: url.searchParams.get("search") || undefined,
  });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  const raw: unknown = await request.json().catch(() => ({}));
  const parsed = exportBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid export filter." }, { status: 400 });
  }

  return handleExport(id, parsed.data);
}
