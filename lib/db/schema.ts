import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const CAMPAIGN_STATUSES = [
  "DRAFT",
  "UPLOADED",
  "PREPROCESSING",
  "PROMPT_READY",
  "COMPANY_FIT",
  "TITLE_FIT",
  "POST_PROCESSING",
  "COMPLETED",
  "PAUSED",
  "FAILED",
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export interface IcpSettings {
  segmentName: string;
  industry: string;
  niche: string;
  subNiche: string;
  headcountMin: number;
  headcountMax: number;
  allowedRegions: string[];
  primaryTitles: string[];
  secondaryTitles: string[];
}

export type StageTimings = Record<string, number>;

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    status: text("status").$type<CampaignStatus>().notNull().default("DRAFT"),
    currentStage: text("current_stage").notNull().default("import"),
    pauseRequested: boolean("pause_requested").notNull().default(false),
    stopRequested: boolean("stop_requested").notNull().default(false),
    icpSettings: jsonb("icp_settings").$type<IcpSettings | null>(),
    activeCompanyPromptVersion: integer("active_company_prompt_version"),
    activeTitlePromptVersion: integer("active_title_prompt_version"),
    totalLlmCalls: integer("total_llm_calls").notNull().default(0),
    totalPromptTokens: integer("total_prompt_tokens").notNull().default(0),
    totalCompletionTokens: integer("total_completion_tokens").notNull().default(0),
    stageTimings: jsonb("stage_timings").$type<StageTimings>().notNull().default({}),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "campaigns_status_check",
      sql`${table.status} IN ('DRAFT','UPLOADED','PREPROCESSING','PROMPT_READY','COMPANY_FIT','TITLE_FIT','POST_PROCESSING','COMPLETED','PAUSED','FAILED')`,
    ),
  ],
);

export const campaignFiles = pgTable(
  "campaign_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"leads_csv" | "icp_pdf">().notNull(),
    filename: text("filename").notNull(),
    storageKey: text("storage_key").notNull(),
    mimeType: text("mime_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    rowCount: integer("row_count"),
    contentBytes: bytea("content_bytes"),
    isGzipped: boolean("is_gzipped").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("campaign_files_kind_check", sql`${table.kind} IN ('leads_csv','icp_pdf')`),
    index("campaign_files_campaign_idx").on(table.campaignId),
  ],
);

export const icpDocuments = pgTable("icp_documents", {
  id: uuid("id").defaultRandom().primaryKey(),
  campaignId: uuid("campaign_id")
    .notNull()
    .unique()
    .references(() => campaigns.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  byteSize: integer("byte_size").notNull(),
  extractedText: text("extracted_text").notNull(),
  settings: jsonb("settings").$type<IcpSettings | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const promptVersions = pgTable(
  "prompt_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"company_fit" | "title_fit">().notNull(),
    version: integer("version").notNull(),
    body: text("body").notNull(),
    generatedBody: text("generated_body").notNull(),
    isEdited: boolean("is_edited").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("prompt_versions_kind_check", sql`${table.kind} IN ('company_fit','title_fit')`),
    uniqueIndex("prompt_versions_unique_idx").on(table.campaignId, table.kind, table.version),
  ],
);

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    rawEmail: text("raw_email"),
    rawFirstName: text("raw_first_name"),
    rawLastName: text("raw_last_name"),
    rawFullName: text("raw_full_name"),
    rawTitle: text("raw_title"),
    rawCompanyName: text("raw_company_name"),
    rawCompanyWebsite: text("raw_company_website"),
    rawCompanyEmployeeCount: text("raw_company_employee_count"),
    rawCompanySize: text("raw_company_size"),
    rawCompanyIndustry: text("raw_company_industry"),
    rawCompanyIndustryTags: text("raw_company_industry_tags"),
    rawCompanyProductsServices: text("raw_company_products_services"),
    rawCompanyDescription: text("raw_company_description"),
    rawCompanySeoDescription: text("raw_company_seo_description"),
    rawCountry: text("raw_country"),
    rawCompanyCountry: text("raw_company_country"),
    rawSeniority: text("raw_seniority"),
    rawDepartment: text("raw_department"),
    rawDomainSettings: text("raw_domain_settings"),
    rawBusinessStatus: text("raw_business_status"),
    rawLinkedin: text("raw_linkedin"),
    normalizedEmail: text("normalized_email"),
    cleanedFirstName: text("cleaned_first_name"),
    cleanedCompanyName: text("cleaned_company_name"),
    companyDomain: text("company_domain"),
    companyKey: text("company_key"),
    titleKey: text("title_key"),
    parsedHeadcount: integer("parsed_headcount"),
    effectiveCountry: text("effective_country"),
    isPersonalEmail: boolean("is_personal_email"),
    domainMatchTier: text("domain_match_tier"),
    status: text("status")
      .$type<"imported" | "dropped" | "qualified" | "disqualified">()
      .notNull()
      .default("imported"),
    dropReason: text("drop_reason").$type<
      | "blank_email"
      | "malformed_email"
      | "duplicate_email"
      | "personal_email"
      | "domain_mismatch"
      | null
    >(),
    dropSubReason: text("drop_sub_reason"),
    companyFit: text("company_fit").$type<"fit" | "no_fit" | "error" | null>(),
    companyFitReason: text("company_fit_reason"),
    companyFitModel: text("company_fit_model"),
    companyFitPromptVersion: integer("company_fit_prompt_version"),
    companyFitAt: timestamp("company_fit_at", { withTimezone: true }),
    titleFit: text("title_fit").$type<"fit" | "no_fit" | "error" | null>(),
    titleFitReason: text("title_fit_reason"),
    titleFitModel: text("title_fit_model"),
    titleFitPromptVersion: integer("title_fit_prompt_version"),
    titleFitAt: timestamp("title_fit_at", { withTimezone: true }),
    qualifiedAt: timestamp("qualified_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "leads_status_check",
      sql`${table.status} IN ('imported','dropped','qualified','disqualified')`,
    ),
    check(
      "leads_drop_reason_check",
      sql`${table.dropReason} IS NULL OR ${table.dropReason} IN ('blank_email','malformed_email','duplicate_email','personal_email','domain_mismatch')`,
    ),
    check(
      "leads_company_fit_check",
      sql`${table.companyFit} IS NULL OR ${table.companyFit} IN ('fit','no_fit','error')`,
    ),
    check(
      "leads_title_fit_check",
      sql`${table.titleFit} IS NULL OR ${table.titleFit} IN ('fit','no_fit','error')`,
    ),
    uniqueIndex("leads_campaign_row_unique_idx").on(table.campaignId, table.rowNumber),
    index("leads_campaign_status_idx").on(table.campaignId, table.status),
    index("leads_campaign_email_idx").on(table.campaignId, table.normalizedEmail),
    index("leads_campaign_fit_idx").on(table.campaignId, table.companyFit, table.titleFit),
    index("leads_campaign_company_key_idx").on(table.campaignId, table.companyKey),
    index("leads_campaign_title_key_idx").on(table.campaignId, table.titleKey),
  ],
);

export const importChunks = pgTable(
  "import_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunk_index").notNull(),
    rowCount: integer("row_count").notNull(),
    errorCount: integer("error_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("import_chunks_campaign_idx").on(table.campaignId, table.chunkIndex)],
);

export const importErrors = pgTable(
  "import_errors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    message: text("message").notNull(),
    rawLine: text("raw_line").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("import_errors_campaign_idx").on(table.campaignId, table.rowNumber)],
);

export const processingJobs = pgTable("processing_jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  campaignId: uuid("campaign_id")
    .notNull()
    .unique()
    .references(() => campaigns.id, { onDelete: "cascade" }),
  stage: text("stage").notNull().default("import"),
  status: text("status")
    .$type<"pending" | "running" | "paused" | "completed" | "failed">()
    .notNull()
    .default("pending"),
  totalItems: integer("total_items").notNull().default(0),
  processedItems: integer("processed_items").notNull().default(0),
  failedItems: integer("failed_items").notNull().default(0),
  lastBatch: integer("last_batch").notNull().default(0),
  lockedBy: text("locked_by"),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const processingBatches = pgTable(
  "processing_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    stage: text("stage").$type<"company_fit" | "title_fit">().notNull(),
    batchIndex: integer("batch_index").notNull(),
    status: text("status")
      .$type<"pending" | "running" | "completed" | "failed">()
      .notNull()
      .default("pending"),
    itemKeys: jsonb("item_keys").$type<string[]>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    lockedBy: text("locked_by"),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastError: text("last_error"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("processing_batches_stage_check", sql`${table.stage} IN ('company_fit','title_fit')`),
    check(
      "processing_batches_status_check",
      sql`${table.status} IN ('pending','running','completed','failed')`,
    ),
    uniqueIndex("processing_batches_unique_idx").on(
      table.campaignId,
      table.stage,
      table.batchIndex,
    ),
    index("processing_batches_claim_idx").on(table.campaignId, table.stage, table.status),
  ],
);

export const processingErrors = pgTable(
  "processing_errors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    batchIndex: integer("batch_index"),
    itemKey: text("item_key"),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("processing_errors_campaign_idx").on(table.campaignId)],
);

export const companyFitCache = pgTable(
  "company_fit_cache",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    companyKey: text("company_key").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    fit: text("fit").$type<"fit" | "no_fit">().notNull(),
    reason: text("reason").notNull(),
    model: text("model").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("company_fit_cache_fit_check", sql`${table.fit} IN ('fit','no_fit')`),
    uniqueIndex("company_fit_cache_unique_idx").on(
      table.campaignId,
      table.companyKey,
      table.promptVersion,
    ),
  ],
);

export const titleFitCache = pgTable(
  "title_fit_cache",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    titleKey: text("title_key").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    fit: text("fit").$type<"fit" | "no_fit">().notNull(),
    reason: text("reason").notNull(),
    model: text("model").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("title_fit_cache_fit_check", sql`${table.fit} IN ('fit','no_fit')`),
    uniqueIndex("title_fit_cache_unique_idx").on(
      table.campaignId,
      table.titleKey,
      table.promptVersion,
    ),
  ],
);

export const campaignStats = pgTable("campaign_stats", {
  campaignId: uuid("campaign_id")
    .primaryKey()
    .references(() => campaigns.id, { onDelete: "cascade" }),
  totalImported: integer("total_imported").notNull().default(0),
  droppedBlankEmail: integer("dropped_blank_email").notNull().default(0),
  droppedMalformedEmail: integer("dropped_malformed_email").notNull().default(0),
  droppedDuplicateEmail: integer("dropped_duplicate_email").notNull().default(0),
  remainingAfterPreprocessing: integer("remaining_after_preprocessing").notNull().default(0),
  distinctCompaniesTotal: integer("distinct_companies_total").notNull().default(0),
  distinctCompaniesScored: integer("distinct_companies_scored").notNull().default(0),
  companyFitCount: integer("company_fit_count").notNull().default(0),
  companyNoFitCount: integer("company_no_fit_count").notNull().default(0),
  companyErrorCount: integer("company_error_count").notNull().default(0),
  distinctTitlesTotal: integer("distinct_titles_total").notNull().default(0),
  distinctTitlesScored: integer("distinct_titles_scored").notNull().default(0),
  titleFitCount: integer("title_fit_count").notNull().default(0),
  titleNoFitCount: integer("title_no_fit_count").notNull().default(0),
  titleErrorCount: integer("title_error_count").notNull().default(0),
  droppedPersonalEmail: integer("dropped_personal_email").notNull().default(0),
  droppedDomainMismatch: integer("dropped_domain_mismatch").notNull().default(0),
  finalQualified: integer("final_qualified").notNull().default(0),
  importErrorCount: integer("import_error_count").notNull().default(0),
  modelErrorCount: integer("model_error_count").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
