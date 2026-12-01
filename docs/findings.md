# Step 0 Findings: Sample CSV, ICP PDF, and UI Wireframe

Verified directly against the three files placed in `/samples`:

- `samples/roister_market_research_mixed.csv` (658,194 bytes)
- `samples/Roister_ICP_v5_market_research_segment.pdf` (51,631 bytes, 2 pages)
- `samples/ui_wireframe.jpg` (255,854 bytes)

## 1. Sample CSV (`roister_market_research_mixed.csv`)

### Format & Encoding (including discrepancy vs. prompt)

- **Encoding & BOM**: UTF-8 **with** a UTF-8 BOM (`0xEF 0xBB 0xBF`). Note: the prompt addendum stated "UTF-8 without a BOM", whereas the actual file begins with `ef bb bf`. Both the browser parser and server import/normalization must strip leading `\uFEFF`.
- **Line endings & Delimiter**: CRLF (`\r\n`), comma-delimited (`,`), RFC 4180 double-quoted fields containing embedded commas, newlines/double spaces, and escaped quotes (`""`).
- **Dimensions**: 49 header columns, 337 data rows (`row_number` 1..337). All 337 rows have 49 columns (`0` ragged rows in the sample, though the importer must still capture ragged/unparseable rows in `import_errors`).

### Columns & Per-Column Null Rates (337 data rows)

| #     | Header                                                                                                          | Mapped Canonical Field                                                                      | Empty Count | Null Rate    |
| ----- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------- | ------------ |
| 1     | `First Name`                                                                                                    | `first_name`                                                                                | 0           | 0.0%         |
| 2     | `Last Name`                                                                                                     | `last_name`                                                                                 | 1           | 0.3%         |
| 3     | `Full Name`                                                                                                     | `full_name`                                                                                 | 0           | 0.0%         |
| 4     | `Title`                                                                                                         | `job_title`                                                                                 | 0           | 0.0%         |
| 5     | `Organization`                                                                                                  | `organization` (fallback company name)                                                      | 0           | 0.0%         |
| 6     | `Email`                                                                                                         | `email`                                                                                     | 114         | 33.8%        |
| 7     | `Business Status`                                                                                               | `business_status`                                                                           | 147         | 43.6%        |
| 8     | `Domain Settings`                                                                                               | `domain_settings` (`SMTP_VALID` / `CATCH_ALL_VALID`)                                        | 147         | 43.6%        |
| 9     | `Mobile Phone`                                                                                                  | —                                                                                           | 337         | 100.0%       |
| 10    | `Location`                                                                                                      | `location`                                                                                  | 36          | 10.7%        |
| 11    | `Country`                                                                                                       | `country` (lead country)                                                                    | 36          | 10.7%        |
| 12    | `State`                                                                                                         | `state`                                                                                     | 123         | 36.5%        |
| 13    | `City`                                                                                                          | `city`                                                                                      | 60          | 17.8%        |
| 14    | `Seniority`                                                                                                     | `seniority`                                                                                 | 36          | 10.7%        |
| 15    | `Department`                                                                                                    | `department`                                                                                | 36          | 10.7%        |
| 16    | `LinkedIn`                                                                                                      | `linkedin`                                                                                  | 36          | 10.7%        |
| 17    | `Last Updated`                                                                                                  | —                                                                                           | 36          | 10.7%        |
| 18    | `AI Ark People ID`                                                                                              | —                                                                                           | 36          | 10.7%        |
| 19    | `Company Name`                                                                                                  | `company_name`                                                                              | 0           | 0.0%         |
| 20    | `Company Name for Emails`                                                                                       | ignored for output (pre-cleaned, oddly cased e.g. `Xiq`, `Its - Internet Travel Solutions`) | 0           | 0.0%         |
| 21    | `Company Employee Count`                                                                                        | `company_employee_count` (bucket text e.g. `51-200`)                                        | 36          | 10.7%        |
| 22    | `Company Size`                                                                                                  | `company_size` (numeric headcount)                                                          | 36          | 10.7%        |
| 23    | `Company Total headcount growth (12 months)`                                                                    | —                                                                                           | 36          | 10.7%        |
| 24    | `Company Industry`                                                                                              | `industry`                                                                                  | 36          | 10.7%        |
| 25    | `Company Industry Tags`                                                                                         | `company_industry_tags`                                                                     | 36          | 10.7%        |
| 26    | `Company Product and Services`                                                                                  | `company_products_services`                                                                 | 57          | 16.9%        |
| 27    | `Company Description`                                                                                           | `company_description`                                                                       | 36          | 10.7%        |
| 28    | `Company SEO Description`                                                                                       | `company_seo_description`                                                                   | 140         | 41.5%        |
| 29    | `Company Website`                                                                                               | `company_website` / `company_domain`                                                        | 0           | 0.0%         |
| 30–34 | `Company LinkedIn`, `Followers`, `X`, `Facebook`, `Instagram`                                                   | — (`Instagram` 100.0% null)                                                                 | 36–337      | 10.7%–100.0% |
| 35–42 | `Company Type`, `Locations`, `Location`, `Company Country`, `State`, `City`, `Phone`, `Founding Year`           | `company_country` (36 null / 10.7%)                                                         | 36–43       | 10.7%–12.8%  |
| 43–49 | `Company Annual Revenue`, `Total Funding`, `Last Funding Type/Amount/Date`, `AI Ark account ID`, `Last Updated` | —                                                                                           | 36–313      | 10.7%–92.9%  |

### Sample Rows & Dirty Data Verified

1. **Preprocessing oracle** (337 rows):
   - Total imported: **337**
   - Blank email: **114**
   - Malformed email: **6** (`not-an-email`, `not-an-email-2`, `not-an-email-3`, `a@b`, `b@b`, `c@b` — domain lacks a dot/TLD)
   - Duplicate email (case-insensitive on trimmed email, keeping first by `row_number`): **7** (`duplicate@acme.com`, `duplicate2@acme.com`, `duplicate3@acme.com`, `  DUPLICATE@ACME.COM  `, `  DUPLICATE2@ACME.COM  `, `  DUPLICATE3@ACME.COM  `, plus real pair `jturner@gsdsol.com`)
   - Remaining after preprocessing: **210**
2. **Synthetic test rows vs. enriched rows**:
   - **36** rows are synthetic test rows (`Acme Inc`, `Gmail`, `Northwind LLC`) with no enrichment (`Company Industry`, `Company Description`, `Company Size`, `Country`, `Company Country` all blank) and title `Engineering Manager`.
   - **301** rows are real enriched leads across **201** total unique `Company Name` values and **131** unique `Title` values.
3. **Employee count conflicts**:
   - On **133 of 301** enriched rows, numeric `Company Size` falls outside the `Company Employee Count` bucket (e.g., TeraSky: bucket `201-500`, `Company Size` `139`; Sparks Research: bucket `51-200`, `Company Size` `28`).
   - Rule: prefer numeric `Company Size` for deterministic headcount gating, fall back to parsing `Company Employee Count` bucket, and display both to the company-fit model.
4. **Geography quirk (Lead `Country` vs. `Company Country`)**:
   - `Company Country` on all 301 enriched rows is strictly `United States` (284) or `Canada` (17).
   - Lead `Country` spans 25 countries including Israel (5), India (14), Pakistan (3), Mexico (2), Brazil (2), Nigeria (2), Colombia (3), UK (2), Netherlands (1), Germany (1), Ukraine (1), Australia (1), etc.
   - Because Company Fit evaluates the **company** against the ICP target location (`North America, Europe`), deterministic geography gating uses `Company Country` (falling back to `Country` only if `Company Country` is missing).
5. **Names & unicode**:
   - Hebrew first/last name on row 300: `לימור שלום` (must survive Unicode-aware cleaning intact).
   - Accented characters: `Christian Ochoa Guillén`, `Guillermo Diaz Mondragón`.
   - Empty `Last Name` on row 275 (`Sarah`, `Pacific Coast Trane`).
   - Initials/suffixes that must pass through unchanged: `Peter J`, `Robert W` / `Decker III`, `MD IBRAHIM`, `Nicole Crisostomo`, `Mary Beth`.
   - Prefix test rows: `Dr. Jane`, `Dr. Jane Test2`, `Dr. Jane Test3`.
   - Company name edge cases present: `Automated Logistics Systems, LLC.`, `Hubbard Supply Co.`, `xiQ, Inc.`, `Sweet Futures 1, LLC`, `Golden Star Technology Inc (GST)`, `Innovative, from Clarivate`, `The Marlin Alliance, Inc.`, `ITS - Internet Travel Solutions`, `Quarry (now Marketbridge)`, `Pharmacy Healthcare Solutions, LLC (PHSL)`.
6. **Domain matching**:
   - 20 enriched rows have a hostname difference between email domain and `Company Website`:
     - `fset.ca` vs `https://fset.inc` (Tier 1: same registrable label `fset` across TLDs).
     - Remaining 19 differ in registrable label: e.g., `certifiedpower.com` vs `certifiedpowersolutions.com` (Tier 2 prefix >= 8 chars), `johnsbrothers.com` vs `johnsbrotherssecurity.com` (Tier 2 prefix >= 8 chars), `insourcess.com` vs `insource.solutions` (Tier 2 prefix >= 8 chars), `filtec.com` vs `https://linktr.ee/filtec` (Tier 3 website path slug on shared platform `linktr.ee`), `adapttechteam.com` vs `https://go.adapttechnology.com/Inventor-Corporate-Solutions` (subdomain `go.` stripped by `tldts` -> `adapttechnology.com`), and true mismatches like `jdugan@tpm.com` vs `http://www.thehunleygroup.com`.
7. **Industry distribution**:
   - Dominated by `it services and it consulting` (109 rows) and `software development` (38), plus manufacturing (`automation machinery manufacturing` 14, `industrial machinery manufacturing` 13), `advertising services` (14), `truck transportation` (9), `retail office equipment` (9), `professional training and coaching` (8), alongside true target-segment candidates such as `market research` (5), `business consulting and services` (16), and `outsourcing and offshoring consulting` (4).

## 2. ICP PDF (`Roister_ICP_v5_market_research_segment.pdf`)

- **Organization / Product**: Roister (`roister Core™`, `roister.ai`), Version `v5`.
- **Best-Fit Segments (wider Roister market)**: Market Research & Consulting Firms, SaaS Companies, Cloud Infrastructure & DevOps, E-commerce & Shipping, Franchise-Focused Accounting, Manufacturing And Wholesale, Marketing Agencies.
  - _Decision_: Campaign targets the specific segment block (`Segment: Market Research & Consulting Firms`) rather than the wider best-fit segments list; prompts remain editable in the UI if a user wants to broaden scope.
- **Target Segment Criteria**:
  - **Description**: Firms offering market insights and consulting services.
  - **Industry**: Professional Services | **Niche**: Consulting | **Sub-niche**: Market Research & Consulting.
  - **Headcount**: `51-100, 101-200` (51 to 200 employees).
  - **Target Location**: `North America, Europe`.
- **Decision Makers**:
  - **Primary Buyer Titles**: `Chief Marketing Officer`, `Director of Sales`
  - **Secondary Buyer Titles**: `VP of Strategy`, `Sales Manager`
- **Fit Signals**:
  - **Positive**: Goal to cut costs; Expanding sales efforts.
  - **Negative**: Growing in-house SDRs; Moved to a new platform.
  - **Disqualifying**: No budget for tech investments; Relies solely on inbound marketing.
  - _Note_: The CSV contains no intent/signal columns, so the prompt must instruct the model to apply signals only when explicitly stated in the company text and never reject a company solely for missing signals.

## 3. UI Wireframe (`ui_wireframe.jpg`)

Six screens, with a persistent left sidebar (`roister` wordmark, `Campaigns`, `Settings`):

1. **Dashboard – Campaigns**: Title `Campaigns`, `+ Create Campaign` button top right, table (`Campaign Name`, `Leads`, `Status`, `Created`, `...` row menu), green `Completed` and blue `Processing` badges (plus Draft/Paused/Failed).
2. **Create Campaign – Upload Files**: `Campaign Name` input (`e.g. Honeybadger - Tech Companies`), two dashed drop zones (`Upload Leads CSV` hint `CSV (up to ~30,000 rows)` and `Upload ICP (PDF)` hint `PDF (ICP / Targeting Definition)`), `Cancel` and `Create Campaign` buttons.
3. **Processing – Progress View**: Campaign name + `Processing` badge (+ Pause/Stop controls), 5-step stepper (`Import`, `Clean`, `Company Fit`, `Title Fit`, `Finalize`), progress bar (`Processing leads...`, weighted `%`), 4 counters (`Leads Imported`, `After Cleaning`, `Companies Scored`, `Titles Scored` — notably `Companies Scored` 2,318 vs `11,902` leads confirms company-level deduplication).
4. **Campaign Detail – Prompts**: Back arrow, campaign name, status badge, tabs (`Overview`, `Prompts`, `Files`, `Leads`), stacked `Company-Fit Prompt` and `Title-Fit Prompt` cards with copy icons (+ Edit, Save, Restore generated, version label, and Re-run fit controls).
5. **Campaign Detail – Leads**: Filters (`Company Fit`, `Title Fit`, `Status`), `Export CSV` button, checkbox column, columns (`Email`, `First Name`, `Company`, `Company Fit`, `Title Fit`) with green `Fit` / red `No Fit` badges and `—` for unevaluated titles, numbered pagination (`< 1 2 3 ... 50 >`) and range (`1-50 of 2,485`), expandable details for reasons/drop reason/cleaned names/domain match tier.
6. **Campaign Detail – Overview**: Top row 4 cards (`Total Imported`, `After Cleaning`, `Company Fit`, `Title Fit`), second row 3 cards (`Dropped - Personal Email`, `Dropped - Domain Mismatch`, green `Final Qualified Leads`), and `Processing Breakdown` card reconciling every count (`imported - blank - malformed - duplicate = after cleaning`; `after cleaning - company no fit = company fit`; `company fit - title no fit = title fit`; `title fit - personal - domain mismatch = final qualified`).
