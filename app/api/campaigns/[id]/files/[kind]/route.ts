import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import Papa from "papaparse";
import { z } from "zod";
import { getDb, getPool } from "@/lib/db";
import { campaignFiles } from "@/lib/db/schema";

export const runtime = "nodejs";
export const maxDuration = 60;

const uuidSchema = z.string().uuid();

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; kind: string }> },
) {
  const { id, kind } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid campaign id." }, { status: 400 });
  }

  const db = getDb();
  const pool = getPool();

  if (kind === "icp_pdf") {
    const [file] = await db
      .select()
      .from(campaignFiles)
      .where(and(eq(campaignFiles.campaignId, id), eq(campaignFiles.kind, "icp_pdf")))
      .limit(1);

    if (!file || !file.contentBytes) {
      return NextResponse.json({ error: "ICP PDF not found." }, { status: 404 });
    }

    return new Response(new Uint8Array(file.contentBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${file.filename.replace(/"/g, "")}"`,
      },
    });
  }

  if (kind === "import_errors") {
    const { rows } = await pool.query<{
      row_number: number;
      message: string;
      raw_line: string;
      created_at: string;
    }>(
      `SELECT row_number, message, raw_line, created_at FROM import_errors WHERE campaign_id = $1 ORDER BY row_number ASC`,
      [id],
    );

    const csv = Papa.unparse(rows, {
      columns: ["row_number", "message", "raw_line", "created_at"],
      header: true,
      newline: "\r\n",
    });

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="import-errors.csv"`,
      },
    });
  }

  if (kind === "leads_csv") {
    const [file] = await db
      .select({ filename: campaignFiles.filename })
      .from(campaignFiles)
      .where(and(eq(campaignFiles.campaignId, id), eq(campaignFiles.kind, "leads_csv")))
      .limit(1);

    const filename = file?.filename ?? "uploaded-leads.csv";
    const encoder = new TextEncoder();
    const CHUNK = 1000;
    let lastRow = 0;
    let sentHeader = false;

    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { rows } = await pool.query<{
          row_number: number;
          raw_first_name: string | null;
          raw_last_name: string | null;
          raw_full_name: string | null;
          raw_title: string | null;
          raw_email: string | null;
          raw_company_name: string | null;
          raw_company_website: string | null;
          raw_company_employee_count: string | null;
          raw_company_size: string | null;
          raw_company_industry: string | null;
          raw_country: string | null;
          raw_company_country: string | null;
          raw_linkedin: string | null;
        }>(
          `
          SELECT
            row_number, raw_first_name, raw_last_name, raw_full_name, raw_title,
            raw_email, raw_company_name, raw_company_website,
            raw_company_employee_count, raw_company_size, raw_company_industry,
            raw_country, raw_company_country, raw_linkedin
          FROM leads
          WHERE campaign_id = $1 AND row_number > $2
          ORDER BY row_number ASC
          LIMIT $3
          `,
          [id, lastRow, CHUNK],
        );

        if (rows.length === 0) {
          controller.close();
          return;
        }
        lastRow = rows[rows.length - 1]!.row_number;
        const csvChunk = Papa.unparse(rows, { header: !sentHeader, newline: "\r\n" });
        sentHeader = true;
        controller.enqueue(encoder.encode(csvChunk + "\r\n"));
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
      },
    });
  }

  return NextResponse.json({ error: "Unknown file kind." }, { status: 400 });
}
