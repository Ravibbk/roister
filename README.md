# Roister Lead List Qualification : Live Link: https://roister.onrender.com

We built a full-stack TypeScript web app that cleans and qualifies B2B lead lists against an Ideal Customer Profile (ICP) PDF. You upload a leads CSV and an ICP PDF, the app extracts targeting rules, scores companies and job titles in batches, runs email/domain/name checks, tracks every drop reason, and streams the final qualified list back out as a CSV.

## System Architecture

```mermaid
flowchart LR
  Browser["Browser (PapaParse Web Worker)"] -->|"Chunks <= 1,500 rows / 2.5 MB"| ImportAPI["POST /api/campaigns/:id/import"]
  Browser -->|"ICP PDF multipart"| CreateAPI["POST /api/campaigns"]
  ImportAPI --> NeonDB[("Neon PostgreSQL (Pooled)")]
  CreateAPI --> NeonDB
  WorkerAPI["POST /api/campaigns/:id/worker"] <-->|"FOR UPDATE SKIP LOCKED + 45s lease"| NeonDB
  WorkerAPI -->|"Deduped batches (p-limit)"| LLM["LLM Provider (lib/llm)"]
  WorkerAPI -->|"Self-trigger next tick"| WorkerAPI
  Cron["Cron Safety Net (/api/cron/rescue)"] -->|"Rescue stalled jobs"| WorkerAPI
  Browser -->|"2s poll while tab visible"| DetailAPI["GET /api/campaigns/:id"]
  ExportAPI["POST /api/campaigns/:id/export"] -->|"Keyset cursor stream"| Browser
```

## Qualification Pipeline (Fixed Order)

Every campaign runs stages in a strict fixed order so every lead is accounted for and every counter reconciles:

```mermaid
flowchart TD
  S0["1. CSV Import (30,000 rows)"] -->|"Drop 900 blank, 300 malformed, 299 duplicate"| S1["2. After SQL Cleaning (28,501 leads)"]
  S1 -->|"1,201 distinct companies scored; drop 27,916 no-fit"| S2["3. Company Fit (585 leads)"]
  S2 -->|"8 distinct titles scored; drop 217 no-fit"| S3["4. Title Fit (368 leads)"]
  S3 -->|"Drop 3 personal emails"| S4["5. Email Check (365 leads)"]
  S4 -->|"Drop 2 domain mismatches + clean names"| S5["6. Final Qualified Leads (363 CSV rows)"]
```

_(Numbers above are from our real end-to-end `30,000`-row synthetic run stored in Neon.)_

1. **Create & Import**: Validates the campaign name and ICP PDF (`unpdf` text extraction). A browser Web Worker (`PapaParse`) streams the CSV in chunks (`<= 1,500` rows and `<= 2.5 MB` JSON per request) so large files stay under serverless payload limits. Unparseable rows go into `import_errors` (downloadable) without stopping the upload.
2. **Preprocessing (SQL)**: Trims and lowercases emails (`LOWER(BTRIM(raw_email))`), drops blank emails, malformed emails (requires one `@`, valid local/domain, at least one dot, valid TLD, no spaces or `..`), and case-insensitive duplicates (keeps the lowest `row_number`). Nothing is hard-deleted; every drop gets a clear `drop_reason`.
3. **Prompt Generation**: Turns the ICP text into editable `company_fit` and `title_fit` prompts stored in `prompt_versions`, plus structured settings (`headcountMin`, `headcountMax`, `allowedRegions`).
4. **Company Fit (Hybrid)**:
   - **Deterministic rules first** (no LLM cost): rejects leads with missing company enrichment (`insufficient_company_data`), headcount outside the ICP range, or country outside allowed regions.
   - **Batched LLM second**: groups surviving leads by normalized `company_key`, classifies each unique company once (`temperature: 0`), saves to `company_fit_cache`, and updates all matching leads via one SQL `UPDATE ... FROM`.
5. **Title Fit**: Evaluates distinct normalized job titles (`title_key`) only for leads that passed Company Fit, caches results in `title_fit_cache`, and updates leads in bulk.
6. **Post-Fit Data Checks & Finalize**:
   - **Personal emails**: removes public mailbox providers (`gmail.com`, `yahoo.com`, `outlook.com`, etc.) unless the company's own domain equals that provider.
   - **3-Tier Domain Matching (`tldts`)**:
     - _Tier 1_: exact registrable label across TLDs (`acme.io` vs `acme.com`, `mail.acme.co.uk` vs `acme.com`).
     - _Tier 2_: prefix match (`>= 8` chars, e.g. `certifiedpower` vs `certifiedpowersolutions`).
     - _Tier 3_: cleaned company name slug or website path slug (e.g. `linktr.ee/filtec`), ignoring shared platforms as company domains.
   - **Name Cleaning (Unicode-aware)**: strips prefixes/symbols (`Dr.`, `Prof.`, emoji) and keeps the first remaining word when something was removed (`Dr. Mary Ann` -> `Mary`; `Jane Smith` stays `Jane Smith`; Hebrew and non-Latin letters stay untouched). Strips trailing company suffixes (`LLC`, `Inc.`, `Ltd`, etc.) and headlines (`-`, `|`, parentheticals) while keeping original values in raw columns.
7. **Streaming CSV Export**: Streams qualified leads (or any active filter / checked rows) in chunks of `1,000` using a keyset cursor (`row_number > last_row_number`).

### Reconciliation Formula

```text
total_imported - blank - malformed - duplicate = remaining_after_preprocessing
remaining_after_preprocessing - company_no_fit - title_no_fit - personal_email - domain_mismatch = final_qualified
```

## How Large Files & Recovery Work

```mermaid
flowchart LR
  Pending["Pending Batch"] -->|"Claim via FOR UPDATE SKIP LOCKED"| Running["Running (45s Lease)"]
  Running -->|"Batch succeeds"| Done["Completed + Cache Saved"]
  Running -->|"Pause / Stop clicked"| Paused["Campaign Paused (Safe Point)"]
  Running -->|"Timeout / Crash"| Expired["Lease Expires -> Reclaimed"]
  Paused -->|"Resume clicked"| Pending
```

- **Chunked browser uploads**: `PapaParse` runs in a Web Worker and uploads idempotent chunks keyed by `(campaign_id, chunk_index)`, keeping every request compact (`<= 2.5 MB`) for reliable proxy and serverless uploads.
- **Set-based SQL**: Cleaning, stats updates, and company/title fan-out run as bulk SQL (`ROW_NUMBER()`, `UNNEST`, `UPDATE ... FROM`) instead of per-row JS loops.
- **Deduplication & Caching**: 28,501 cleaned leads collapsed to 1,201 unique companies (`~23.7x` reduction), saving 95%+ of LLM calls. Results are cached per `(campaign_id, key, prompt_version)` so re-runs and resumes never pay twice.
- **Resilience**: Built-in `withDbRetry` handles transient socket resets, exponential backoff handles LLM `429`/`503` spikes, and unparseable model outputs are marked `error` (never hidden as `no_fit`) for **Retry failed**.
- **Fast Reads**: Dashboard & Overview read one `campaign_stats` row instead of counting tens of thousands of rows live, and the Leads table uses keyset cursor pagination (`row_number > cursor`).

### Hot Query `EXPLAIN` Notes

1. **Batch Claim (`processing_batches_claim_idx` on `(campaign_id, stage, status)`)**: The `FOR UPDATE SKIP LOCKED` CTE reads only pending/expired batches in the target campaign/stage and locks 1 row (`LIMIT 1`), avoiding table scans and lock contention.
2. **Leads Cursor Paging (`leads_campaign_row_unique_idx` on `(campaign_id, row_number)`)**: Queries using `WHERE campaign_id = $1 AND row_number > $2 ORDER BY row_number ASC LIMIT 50` run as fast O(log N) index scans even on deep pages.
3. **Result Fan-Out (`leads_campaign_company_key_idx` on `(campaign_id, company_key)`)**: Bulk updates across matching companies use bitmap index scans per key batch.

## Measured Results & Evaluations

| Dataset / Benchmark                               | Model                   | Total Rows | Cleaned | Distinct Companies | LLM Calls | Tokens (In / Out) |       Qualified Leads | Reconciled |
| ------------------------------------------------- | ----------------------- | ---------: | ------: | -----------------: | --------: | ----------------- | --------------------: | :--------: |
| `samples/roister_market_research_mixed.csv`       | `gemini-3.5-flash-lite` |        337 |     210 |                147 |         6 | 29,538 / 5,457    |     4 (`1,616` B CSV) |    Yes     |
| `samples/synthetic_10k.csv`                       | `gemini-3.1-flash-lite` |     10,000 |   9,501 |                401 |         7 | 49,441 / 9,276    | 315 (`118,747` B CSV) |    Yes     |
| `samples/synthetic_30k.csv` (Pause/Resume tested) | `gemini-3.1-flash-lite` |     30,000 |  28,501 |              1,201 |        28 | 274,582 / 40,036  | 363 (`136,245` B CSV) |    Yes     |

- **30k Stage Timings**: Clean `64.4s` | Prompt Gen `12.9s` | Company Fit `273.6s` (incl. 503 retries & Pause/Resume test) | Title Fit `15.6s` | Finalize & Post-Fit `26.5s`.
- **Title Golden Eval (`npm run eval:titles` on `samples/title_golden.csv`)**: **39 / 39 (`100.0%`)** agreement using `gemini-3.5-flash-lite`.

## UI Walkthrough (Screenshots)

### 1. Campaigns Dashboard

Shows all campaigns with lead counts, status badges (`Completed`, `Processing`, `Paused`, `Failed`, `Draft`), created dates, and quick row actions.

![Campaigns Dashboard](docs/screenshots/01-campaigns-dashboard.png)

### 2. Create Campaign & Chunked Upload

Upload the Leads CSV (parsed in a browser Web Worker and streamed in chunks) alongside the ICP PDF.

![Create Campaign Form](docs/screenshots/02-create-campaign.png)

![Uploading Leads CSV and Extracting ICP PDF](docs/screenshots/03-create-uploading.png)

### 3. Live Processing Stepper

Tracks progress across the 5 stages (`Import`, `Clean`, `Company Fit`, `Title Fit`, `Finalize`) with monotonic percentage, live counters (`Leads Imported`, `After Cleaning`, `Companies Scored`, `Titles Scored`), and **Pause** / **Stop** controls.

![Live Processing Stepper](docs/screenshots/04-processing-progress.png)

### 4. Campaign Overview & Processing Breakdown

Summarizes total imported leads, surviving leads after preprocessing, fit counts, post-fit drops, qualification rate, and a full reconciled breakdown.

![Campaign Overview and Breakdown](docs/screenshots/05-campaign-overview.png)

### 5. ICP Prompts (Editable & Versioned)

Displays generated **Company-Fit** and **Title-Fit** prompts with character count, copy button, editing, restore generated, version labels, and **Re-run fit with these prompts**.

![Prompts Tab](docs/screenshots/06-prompts-tab.jpg)

### 6. Uploaded Files, Import Errors & Extracted ICP Text

Download links for the uploaded CSV, ICP PDF, and any CSV parsing errors, plus the extracted ICP text used for prompt generation.

![Files Tab](docs/screenshots/07-files-tab.jpg)

### 7. Leads Results Table & Export CSV

Server-side keyset pagination with `Company Fit`, `Title Fit`, and `Status` filters, search, expandable lead reasons/metadata, row selection, and streaming **Export CSV**.

![Leads Results Table](docs/screenshots/08-leads-table.png)

### 8. Settings & Health

Displays live PostgreSQL (Neon) connection status, LLM provider/model, batch sizes, concurrency, and per-campaign row limit.

![Settings and Connection Health](docs/screenshots/09-settings-health.png)

## UI Walkthrough (Screenshots)

### 1. Campaigns Dashboard
Shows all campaigns with lead counts, status badges (`Completed`, `Processing`, `Paused`, `Failed`, `Draft`), created dates, and quick row actions.

![Campaigns Dashboard](docs/screenshots/01-campaigns-dashboard.png)

### 2. Create Campaign & Chunked Upload
Upload the Leads CSV (parsed in a browser Web Worker and streamed in chunks) alongside the ICP PDF.

![Create Campaign Form](docs/screenshots/02-create-campaign.png)

![Uploading Leads CSV and Extracting ICP PDF](docs/screenshots/03-create-uploading.png)

### 3. Live Processing Stepper
Tracks progress across the 5 stages (`Import`, `Clean`, `Company Fit`, `Title Fit`, `Finalize`) with monotonic percentage, live counters (`Leads Imported`, `After Cleaning`, `Companies Scored`, `Titles Scored`), and **Pause** / **Stop** controls.

![Live Processing Stepper](docs/screenshots/04-processing-progress.png)

### 4. Campaign Overview & Processing Breakdown
Summarizes total imported leads, surviving leads after preprocessing, fit counts, post-fit drops, qualification rate, and a full reconciled breakdown.

![Campaign Overview and Breakdown](docs/screenshots/05-campaign-overview.png)

### 5. ICP Prompts (Editable & Versioned)
Displays generated **Company-Fit** and **Title-Fit** prompts with character count, copy button, editing, restore generated, version labels, and **Re-run fit with these prompts**.

![Prompts Tab](docs/screenshots/06-prompts-tab.jpg)

### 6. Uploaded Files, Import Errors & Extracted ICP Text
Download links for the uploaded CSV, ICP PDF, and any CSV parsing errors, plus the extracted ICP text used for prompt generation.

![Files Tab](docs/screenshots/07-files-tab.jpg)

### 7. Leads Results Table & Export CSV
Server-side keyset pagination with `Company Fit`, `Title Fit`, and `Status` filters, search, expandable lead reasons/metadata, row selection, and streaming **Export CSV**.

![Leads Results Table](docs/screenshots/08-leads-table.png)

### 8. Settings & Health
Displays live PostgreSQL (Neon) connection status, LLM provider/model, batch sizes, concurrency, and per-campaign row limit.

![Settings and Connection Health](docs/screenshots/09-settings-health.png)

## Assumptions & Trade-Offs

- **Target Segment Scope**: The ICP v5 PDF lists general segments alongside a dedicated `Market Research & Consulting Firms` section. Generated prompts target that specific segment block by default, and operators can edit prompts in the UI to widen scope.
- **Missing Company Domain**: Leads without a website fall back to Tier 3 (company-name slug match). If Tier 3 fails, they drop as `domain_mismatch` with `drop_sub_reason = 'missing_company_domain'`.
- **Duplicate Email Tie-Breaker**: Case-insensitive trimmed duplicates keep the first occurrence in CSV order (lowest `row_number`).
- **Headcount Conflicts**: Numeric `Company Size` and text `Company Employee Count` disagree on 133 of 301 enriched sample rows. Deterministic gating uses numeric `Company Size` first, falls back to the bucket, and sends both to the LLM.
- **Company vs. Lead Geography**: Geography gating checks `Company Country` first (falling back to `Country`), so remote/global managers at North American or European firms still qualify.
- **Sample Synthetic Test Rows (`Acme Inc`, `Gmail`, `Northwind LLC`)**: These 36 rows have no company enrichment and title `Engineering Manager`, so they fail Company Fit before post-fit checks run. We precompute `is_personal_email`, `domain_match_tier`, and cleaned names during cleaning for visibility in the Leads table, and test post-fit rules directly in `tests/clean.test.ts`.
- **Model Failures**: Failed batch items retry once; any remaining failures stay marked `error` so operators can re-run them via **Retry failed** instead of silently dropping leads.

## Local Setup

Prerequisites: Node.js 22+, npm, and a PostgreSQL / Neon database.

```bash
cp .env.example .env
# Fill in DATABASE_URL, DATABASE_URL_UNPOOLED, LLM_PROVIDER, LLM_API_KEY, LLM_MODEL, CRON_SECRET

npm install
npm run db:migrate
npm run dev
```

Sample files are in `/samples`:

- `samples/roister_market_research_mixed.csv`
- `samples/Roister_ICP_v5_market_research_segment.pdf`
- `samples/title_golden.csv`
- `samples/ui_wireframe.jpg`

Generate large synthetic CSV files (`10k`, `30k`, `100k`, git-ignored):

```bash
npm run gen:large
```

Run checks and evaluations:

```bash
npm run typecheck
npm run lint
npm run test
npm run eval:titles
```

## Environment Variables

| Variable                 | Description                                                               |
| ------------------------ | ------------------------------------------------------------------------- |
| `DATABASE_URL`           | Pooled PostgreSQL URL for Next.js routes and worker                       |
| `DATABASE_URL_UNPOOLED`  | Direct PostgreSQL URL for Drizzle migrations                              |
| `LLM_PROVIDER`           | LLM adapter (`openai`, `gemini`, `anthropic`)                             |
| `LLM_API_KEY`            | Provider API key (server-only)                                            |
| `LLM_MODEL`              | Fast classification model (e.g. `gpt-4o-mini` or `gemini-3.1-flash-lite`) |
| `COMPANY_FIT_BATCH_SIZE` | Companies per LLM request (20–40 recommended)                             |
| `TITLE_FIT_BATCH_SIZE`   | Job titles per LLM request (20–40 recommended)                            |
| `MAX_CONCURRENT_BATCHES` | Max parallel LLM calls per worker tick                                    |
| `CRON_SECRET`            | Bearer token protecting `/api/cron/rescue`                                |
| `NEXT_PUBLIC_APP_URL`    | Public deployment URL for worker self-triggering                          |
| `MAX_CAMPAIGN_ROWS`      | Per-campaign row limit guard (default `50000`)                            |

## Deployment (Render)

1. Connect this public GitHub repo as a **Web Service** on Render (`Node`).
2. Build Command: `npm install && npm run db:migrate && npm run build`
3. Start Command: `npm run start`
4. Add all environment variables from `.env.example` (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `CRON_SECRET`, `MAX_CAMPAIGN_ROWS`, and `NEXT_PUBLIC_APP_URL`; `RENDER_EXTERNAL_URL` is auto-detected if `NEXT_PUBLIC_APP_URL` is omitted).

## Known Limitations

- Stalled-job recovery relies on worker self-triggering and 2-second tab-visible UI polling, with `/api/cron/rescue` available as a scheduled cron hook.
- Single campaigns above `50,000` rows are blocked by `MAX_CAMPAIGN_ROWS` unless raised via env.
- Raw CSV bytes are not stored in separate blob storage; CSV downloads in the Files tab stream from the persisted `leads` rows.
