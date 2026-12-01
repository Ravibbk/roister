import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, getPool } from "@/lib/db";
import { campaignFiles, campaigns, campaignStats, icpDocuments } from "@/lib/db/schema";
import { extractIcpPdfText, PdfValidationError } from "@/lib/pipeline/pdf";

export const runtime = "nodejs";

const createCampaignNameSchema = z
  .string()
  .trim()
  .min(2, "Campaign name must be at least 2 characters.")
  .max(120, "Campaign name must be under 120 characters.");

export async function GET() {
  try {
    const pool = getPool();
    const { rows } = await pool.query<{
      id: string;
      name: string;
      status: string;
      current_stage: string;
      total_imported: number;
      final_qualified: number;
      created_at: string;
      updated_at: string;
      started_at: string | null;
      finished_at: string | null;
      error: string | null;
    }>(
      `
      SELECT
        c.id,
        c.name,
        c.status,
        c.current_stage,
        COALESCE(s.total_imported, 0)::int AS total_imported,
        COALESCE(s.final_qualified, 0)::int AS final_qualified,
        c.created_at,
        c.updated_at,
        c.started_at,
        c.finished_at,
        c.error
      FROM campaigns c
      LEFT JOIN campaign_stats s ON s.campaign_id = c.id
      ORDER BY c.created_at DESC
      `,
    );

    return NextResponse.json({
      campaigns: rows.map((r) => ({
        id: r.id,
        name: r.name,
        status: r.status,
        currentStage: r.current_stage,
        totalImported: r.total_imported,
        finalQualified: r.final_qualified,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        startedAt: r.started_at,
        finishedAt: r.finished_at,
        error: r.error,
      })),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Failed to load campaigns: ${err.message}`
            : "Failed to load campaigns.",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const rawName = formData.get("name");
    const icpFile = formData.get("icpFile");

    const parsedName = createCampaignNameSchema.safeParse(rawName);
    if (!parsedName.success) {
      return NextResponse.json(
        { error: parsedName.error.issues[0]?.message ?? "Invalid campaign name." },
        { status: 400 },
      );
    }

    if (!(icpFile instanceof File)) {
      return NextResponse.json({ error: "Please attach an ICP PDF file." }, { status: 400 });
    }

    if (icpFile.type !== "application/pdf" && !icpFile.name.toLowerCase().endsWith(".pdf")) {
      return NextResponse.json(
        { error: "ICP file must be a valid .pdf document." },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await icpFile.arrayBuffer());
    const extractedText = await extractIcpPdfText(buffer, icpFile.name);

    const db = getDb();
    const [campaign] = await db
      .insert(campaigns)
      .values({
        name: parsedName.data,
        status: "DRAFT",
        currentStage: "import",
      })
      .returning();

    if (!campaign) {
      throw new Error("Failed to insert campaign record");
    }

    await db.insert(campaignStats).values({
      campaignId: campaign.id,
    });

    await db.insert(campaignFiles).values({
      campaignId: campaign.id,
      kind: "icp_pdf",
      filename: icpFile.name,
      storageKey: `campaigns/${campaign.id}/icp.pdf`,
      mimeType: "application/pdf",
      byteSize: buffer.byteLength,
      contentBytes: buffer,
    });

    await db.insert(icpDocuments).values({
      campaignId: campaign.id,
      filename: icpFile.name,
      byteSize: buffer.byteLength,
      extractedText,
    });

    return NextResponse.json(
      {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        icpFilename: icpFile.name,
        extractedChars: extractedText.length,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof PdfValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Could not create campaign. Please check your inputs and database connection." },
      { status: 500 },
    );
  }
}
