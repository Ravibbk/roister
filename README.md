# Roister Lead List Qualification

We built a full-stack TypeScript application for qualifying B2B outbound lead lists against an uploaded Ideal Customer Profile (ICP) PDF. It ingests large CSV exports in chunks, runs set-based SQL preprocessing, generates editable classification prompts from the ICP, evaluates distinct companies and titles via batched LLM calls, applies deterministic post-fit email/domain/name checks, and streams the reconciled qualified list back out as a CSV.

## Architecture

```mermaid
flowchart LR
  Browser["Browser (PapaParse Web Worker)"] -->|2,000-row chunks| ImportAPI["POST /api/campaigns/:id/import"]
  Browser -->|ICP PDF multipart| CreateAPI["POST /api/campaigns"]
  ImportAPI --> NeonDB[("Neon PostgreSQL (Pooled)")]
  CreateAPI --> NeonDB
  WorkerAPI["POST /api/campaigns/:id/worker"] <-->|FOR UPDATE SKIP LOCKED + 45s lease| NeonDB
  WorkerAPI -->|Deduped Batches (p-limit)| LLM["LLM Provider (lib/llm)"]
  WorkerAPI -->|Self-trigger next tick| WorkerAPI
  Cron["Vercel Cron (/api/cron/rescue)"] -->|Rescue stalled jobs| WorkerAPI
  Browser -->|2s Visibility Poll| DetailAPI["GET /api/campaigns/:id"]
  ExportAPI["POST /api/campaigns/:id/export"] -->|Keyset Cursor Stream| Browser
```

## Pipeline Stages (Fixed Order)

Every campaign runs stages in the strict order required so all counts reconcile:

1. **Create & Import**: Validates the campaign name and ICP PDF (magic header, size, non-empty text extraction via `unpdf`), then parses the CSV in a browser Web Worker (`PapaParse`) and posts idempotent 2,000-row chunks keyed by `(campaign_id, chunk_index)`. Ragged/unparseable CSV rows are logged to `import_errors` and downloadable without aborting the import.
2. **Preprocessing (set-based SQL)**: Normalizes emails (`LOWER(BTRIM(raw_email))`), drops `blank_email`, drops `malformed_email` (requires single `@`, non-empty local part, domain with at least one dot and valid TLD, no spaces or consecutive dots), and drops `duplicate_email` (keeping the lowest `row_number`). Precomputes cleaned names, `company_key`, `title_key`, `is_personal_email`, and `domain_match_tier` for surviving rows. Completes cleanly if zero leads remain.
3. **Prompt Generation**: Extracts structured targeting settings (`headcountMin`, `headcountMax`, `allowedRegions`, primary/secondary titles) and generates editable `company_fit` and `title_fit` prompts stored in `prompt_versions`.
4. **Company Fit (hybrid)**:
   - Deterministic gates reject leads with no enrichment (`insufficient_company_data`), headcount outside the ICP range, or company country outside target regions with zero LLM calls.
   - Distinct remaining companies (grouped by `company_key`) are batched (`COMPANY_FIT_BATCH_SIZE`), classified via `lib/llm` at `temperature: 0`, cached in `company_fit_cache`, and fanned out via `UPDATE ... FROM`.
5. **Title Fit**: Evaluates distinct `title_key` values only for `company_fit = 'fit'` leads, caches results in `title_fit_cache`, and fans out via `UPDATE ... FROM`.
6. **Post-Fit Checks & Finalize**: Runs in strict order on `company_fit = 'fit' AND title_fit = 'fit'` leads:
   - **Personal email removal**: drops public mailbox domains (`gmail.com`, `yahoo.com`, `outlook.com`, etc.) unless the company's own registrable domain matches the mailbox domain.
   - **3-tier domain matching (`tldts`)**: Tier 1 exact registrable label across TLDs (`acme.io` vs `acme.com`, `mail.acme.co.uk` vs `acme.com`), Tier 2 prefix match (`>= 8` chars, e.g. `certifiedpower` vs `certifiedpowersolutions`), Tier 3 company-name slug or website path slug (e.g. `linktr.ee/filtec`), rejecting shared platforms as own domains.
   - **Unicode-aware name cleaning**: strips person prefixes/symbols (`Dr.`, `Prof.`, emoji) while keeping non-Latin scripts intact (e.g. Hebrew `לימור`), and strips trailing company legal suffixes and headlines while preserving original values.
7. **Streaming CSV Export**: Streams qualified (or filtered/selected) leads via keyset cursor (`row_number > last_row_number`) using `Papa.unparse`, never buffering a full export in memory.

### Reconciliation Invariant

```
total_imported - dropped_blank_email - dropped_malformed_email - dropped_duplicate_email
  = remaining_after_preprocessing

remaining_after_preprocessing - company_no_fit - title_no_fit - dropped_personal_email - dropped_domain_mismatch
  = final_qualified
```

## How Large Files Are Handled

- **Browser-side chunked parsing**: Avoids Vercel's ~4.5 MB request body cap by streaming chunks of 2,000 rows from a Web Worker to `/api/campaigns/[id]/import`.
- **Set-based SQL**: Preprocessing and result fan-out execute as set-based SQL (`ROW_NUMBER()`, `UPDATE ... FROM UNNEST(...)`) rather than per-row JavaScript loops.
- **Distinct-company & distinct-title deduplication**: Companies and titles are scored once per unique `(campaign_id, key, prompt_version)` and cached in `company_fit_cache` / `title_fit_cache`.
- **Leased batch worker (`FOR UPDATE SKIP LOCKED`)**: Each worker invocation claims pending or lease-expired batches (`locked_until`), executes within a 32s budget under `maxDuration = 60`, checkpoints after every batch, and self-triggers the next tick. Client polling (2s when tab visible) and `/api/cron/rescue` rescue any stalled runs.
- **Precomputed stats & keyset pagination**: Dashboard and Overview read a single `campaign_stats` row instead of running live `count(*)` queries across `leads`.

### Hot Query `EXPLAIN` Notes

1. **Batch claiming (`processing_batches_claim_idx` on `(campaign_id, stage, status)`)**: The `FOR UPDATE SKIP LOCKED` CTE scans only matching `(campaign_id, stage, status)` index entries and locks a single row (`LIMIT 1`), avoiding table scans and lock contention across concurrent workers.
2. **Leads pagination (`leads_campaign_row_unique_idx` on `(campaign_id, row_number)`)**: Keyset/range queries (`WHERE campaign_id = $1 AND row_number > $2 ORDER BY row_number ASC LIMIT 50`) perform an index-only range scan in O(log N) regardless of page depth.
3. **Fan-out updates (`leads_campaign_company_key_idx` on `(campaign_id, company_key)`)**: Bulk `UPDATE leads ... WHERE campaign_id = $1 AND company_key = ANY(...)` uses bitmap index scan per company key batch.

## Measured Performance & Evaluations

- **Sample CSV (`samples/roister_market_research_mixed.csv`)**: 337 rows, 114 blank emails, 6 malformed, 7 duplicate, 210 remaining after preprocessing; live Neon + `gemini-3.5-flash-lite` end-to-end run (`142.2s` total across 6 LLM calls, `29,538` prompt / `5,457` completion tokens) yielded 147 distinct companies scored, 4 `company_fit`, 206 `company_no_fit`, 3 distinct titles scored, 4 `final_qualified` (reconciled `true`), and a 1,616-byte 5-line CSV export.
- **Title golden evaluation (`npm run eval:titles` against `samples/title_golden.csv`)**: 39 / 39 (100.0%) on `gemini-3.5-flash-lite`.
- **10,000-row synthetic CSV (`samples/synthetic_10k.csv`)**: End-to-end Neon + `gemini-3.1-flash-lite` run imported 10,000 rows, preprocessed to 9,501 remaining (`19.1s`), generated prompts (`9.1s`), scored 401 distinct companies (`14.9s`, `510` fit / `8,991` no_fit), scored 24 distinct titles (`15.8s`, `321` fit / `189` no_fit), dropped 3 personal emails and 3 domain mismatches, and finalized 315 qualified leads (`reconciled: true`, 7 total LLM calls, `49,441` prompt / `9,276` completion tokens, `118,747`-byte 316-line CSV export).
- **30,000-row synthetic CSV (`samples/synthetic_30k.csv`)**: End-to-end Neon + `gemini-3.1-flash-lite` run (with mid-run Pause & Resume verified) imported 30,000 rows in `20` 1,500-row chunks via `UNNEST`, preprocessed 28,501 remaining rows (`64.4s`; 900 blank, 300 malformed, 299 duplicate), generated prompts (`12.9s`), deduplicated 28,501 leads down to 1,201 distinct companies (`~23.7x` dedupe ratio) scored in 28 total LLM calls (`274,582` prompt / `40,036` completion tokens; `273.6s` incl. retry/pause recovery; `585` fit / `27,916` no_fit), scored 8 distinct titles (`15.6s`, `368` fit / `217` no_fit), finalized (`26.5s`, 3 personal / 2 domain drops), and produced 363 qualified leads (`reconciled: true`, `136,245`-byte 364-line CSV export).

## Assumptions & Trade-Offs

- **Target segment scope**: The ICP v5 PDF lists multiple "best-fit segments" (`SaaS`, `Cloud`, `E-commerce`, etc.) alongside the specific `Market Research & Consulting Firms` segment block. We target the specific segment block for this campaign while leaving the generated prompts editable so operators can widen scope.
- **Missing company domain**: Leads without a company website fall back to Tier 3 (company-name slug match). If Tier 3 fails, the lead is dropped as `domain_mismatch` with `drop_sub_reason = 'missing_company_domain'`.
- **Duplicate email tie-breaking**: When emails collide case-insensitively after trimming, the lowest `row_number` (first occurrence in CSV order) is kept and later occurrences are marked `dropped` (`duplicate_email`).
- **Headcount conflicts**: Numeric `Company Size` disagrees with the `Company Employee Count` bucket on 133 of 301 enriched sample rows. Deterministic gating prefers numeric `Company Size`, falls back to the bucket, and passes both fields to the company-fit prompt.
- **Company geography vs. lead geography**: Deterministic geography gating evaluates `Company Country` (falling back to `Country` when missing), because global sales managers in North American/European companies still belong to target-region firms.
- **Synthetic test rows (`Acme Inc`, `Gmail`, `Northwind LLC`)**: These 36 rows have no company enrichment and title `Engineering Manager`, so they fail the deterministic company-fit gate (`insufficient_company_data`) and never reach post-fit checks in the strict pipeline order. We precompute `is_personal_email`, `domain_match_tier`, and cleaned names during preprocessing so reviewers can inspect those columns in the Leads table, and verify post-fit behavior in `tests/clean.test.ts`.
- **Model failures**: Unparseable or missing batch items are retried once individually; remaining failures are marked `error` (`company_fit = 'error'` or `title_fit = 'error'`), never defaulted silently to `no_fit`, and can be retried via **Retry failed**.

## Local Setup

Prerequisites: Node.js 22+, npm, and a PostgreSQL / Neon database.

```bash
cp .env.example .env
# Populate DATABASE_URL, DATABASE_URL_UNPOOLED, LLM_PROVIDER, LLM_API_KEY, LLM_MODEL, CRON_SECRET

npm install
npm run db:migrate
npm run dev
```

Sample inputs live in `/samples`:

- `samples/roister_market_research_mixed.csv`
- `samples/Roister_ICP_v5_market_research_segment.pdf`
- `samples/title_golden.csv`
- `samples/ui_wireframe.jpg`

Generate synthetic large CSVs (10k, 30k, 100k rows, git-ignored):

```bash
npm run gen:large
```

Run checks and tests:

```bash
npm run typecheck
npm run lint
npm run test
npm run eval:titles
```

## Environment Variables

| Variable                 | Description                                                                     |
| ------------------------ | ------------------------------------------------------------------------------- |
| `DATABASE_URL`           | Pooled PostgreSQL connection string used by the Next.js runtime and worker      |
| `DATABASE_URL_UNPOOLED`  | Direct PostgreSQL connection string used by Drizzle migrations                  |
| `LLM_PROVIDER`           | LLM adapter (`openai`, `gemini`, `anthropic`)                                   |
| `LLM_API_KEY`            | Provider API key (server-only)                                                  |
| `LLM_MODEL`              | Fast classification model identifier (e.g. `gpt-4o-mini` or `gemini-2.5-flash`) |
| `COMPANY_FIT_BATCH_SIZE` | Distinct companies per LLM call (20–40 recommended)                             |
| `TITLE_FIT_BATCH_SIZE`   | Distinct titles per LLM call (20–40 recommended)                                |
| `MAX_CONCURRENT_BATCHES` | Max concurrent LLM batch requests per worker tick                               |
| `CRON_SECRET`            | Bearer secret protecting `/api/cron/rescue`                                     |
| `NEXT_PUBLIC_APP_URL`    | Public deployment base URL for worker self-invocation                           |
| `MAX_CAMPAIGN_ROWS`      | Per-campaign row limit guard (default `50000`)                                  |

## Deployment (Vercel or Render)

### Vercel

1. Push the repository to a public GitHub repository and import it in Vercel.
2. Add all environment variables from `.env.example` (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`).
3. Run `npm run db:migrate` once against Neon, then deploy (`vercel.json` configures hourly `/api/cron/rescue` fallback and worker route sets `maxDuration = 60`).

### Render (Node Web Service)

1. Connect the public GitHub repository as a Web Service on Render.
2. Build Command: `npm install && npm run db:migrate && npm run build`
3. Start Command: `npm run start`
4. Set all environment variables from `.env.example` (`RENDER_EXTERNAL_URL` is used automatically by the worker if `NEXT_PUBLIC_APP_URL` is omitted).

## Known Limitations

- Vercel Hobby plan restricts Cron frequency (hourly/daily), so active progress relies on worker self-triggering plus 2-second client polling while `/api/cron/rescue` acts as a fallback.
- Uploading >50,000 rows in one campaign is blocked by `MAX_CAMPAIGN_ROWS` unless raised via env.
- Raw CSV bytes are not duplicated into object storage; CSV download in the Files tab streams directly from persisted `leads` rows.
