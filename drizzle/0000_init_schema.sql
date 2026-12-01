CREATE TABLE "campaign_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"filename" text NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"row_count" integer,
	"content_bytes" "bytea",
	"is_gzipped" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_files_kind_check" CHECK ("campaign_files"."kind" IN ('leads_csv','icp_pdf'))
);
--> statement-breakpoint
CREATE TABLE "campaign_stats" (
	"campaign_id" uuid PRIMARY KEY NOT NULL,
	"total_imported" integer DEFAULT 0 NOT NULL,
	"dropped_blank_email" integer DEFAULT 0 NOT NULL,
	"dropped_malformed_email" integer DEFAULT 0 NOT NULL,
	"dropped_duplicate_email" integer DEFAULT 0 NOT NULL,
	"remaining_after_preprocessing" integer DEFAULT 0 NOT NULL,
	"distinct_companies_total" integer DEFAULT 0 NOT NULL,
	"distinct_companies_scored" integer DEFAULT 0 NOT NULL,
	"company_fit_count" integer DEFAULT 0 NOT NULL,
	"company_no_fit_count" integer DEFAULT 0 NOT NULL,
	"company_error_count" integer DEFAULT 0 NOT NULL,
	"distinct_titles_total" integer DEFAULT 0 NOT NULL,
	"distinct_titles_scored" integer DEFAULT 0 NOT NULL,
	"title_fit_count" integer DEFAULT 0 NOT NULL,
	"title_no_fit_count" integer DEFAULT 0 NOT NULL,
	"title_error_count" integer DEFAULT 0 NOT NULL,
	"dropped_personal_email" integer DEFAULT 0 NOT NULL,
	"dropped_domain_mismatch" integer DEFAULT 0 NOT NULL,
	"final_qualified" integer DEFAULT 0 NOT NULL,
	"import_error_count" integer DEFAULT 0 NOT NULL,
	"model_error_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"current_stage" text DEFAULT 'import' NOT NULL,
	"pause_requested" boolean DEFAULT false NOT NULL,
	"stop_requested" boolean DEFAULT false NOT NULL,
	"icp_settings" jsonb,
	"active_company_prompt_version" integer,
	"active_title_prompt_version" integer,
	"total_llm_calls" integer DEFAULT 0 NOT NULL,
	"total_prompt_tokens" integer DEFAULT 0 NOT NULL,
	"total_completion_tokens" integer DEFAULT 0 NOT NULL,
	"stage_timings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaigns_status_check" CHECK ("campaigns"."status" IN ('DRAFT','UPLOADED','PREPROCESSING','PROMPT_READY','COMPANY_FIT','TITLE_FIT','POST_PROCESSING','COMPLETED','PAUSED','FAILED'))
);
--> statement-breakpoint
CREATE TABLE "company_fit_cache" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"company_key" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"fit" text NOT NULL,
	"reason" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_fit_cache_fit_check" CHECK ("company_fit_cache"."fit" IN ('fit','no_fit'))
);
--> statement-breakpoint
CREATE TABLE "icp_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"byte_size" integer NOT NULL,
	"extracted_text" text NOT NULL,
	"settings" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "icp_documents_campaign_id_unique" UNIQUE("campaign_id")
);
--> statement-breakpoint
CREATE TABLE "import_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"row_count" integer NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"message" text NOT NULL,
	"raw_line" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"raw_email" text,
	"raw_first_name" text,
	"raw_last_name" text,
	"raw_full_name" text,
	"raw_title" text,
	"raw_company_name" text,
	"raw_company_website" text,
	"raw_company_employee_count" text,
	"raw_company_size" text,
	"raw_company_industry" text,
	"raw_company_industry_tags" text,
	"raw_company_products_services" text,
	"raw_company_description" text,
	"raw_company_seo_description" text,
	"raw_country" text,
	"raw_company_country" text,
	"raw_seniority" text,
	"raw_department" text,
	"raw_domain_settings" text,
	"raw_business_status" text,
	"raw_linkedin" text,
	"normalized_email" text,
	"cleaned_first_name" text,
	"cleaned_company_name" text,
	"company_domain" text,
	"company_key" text,
	"title_key" text,
	"parsed_headcount" integer,
	"effective_country" text,
	"is_personal_email" boolean,
	"domain_match_tier" text,
	"status" text DEFAULT 'imported' NOT NULL,
	"drop_reason" text,
	"drop_sub_reason" text,
	"company_fit" text,
	"company_fit_reason" text,
	"company_fit_model" text,
	"company_fit_prompt_version" integer,
	"company_fit_at" timestamp with time zone,
	"title_fit" text,
	"title_fit_reason" text,
	"title_fit_model" text,
	"title_fit_prompt_version" integer,
	"title_fit_at" timestamp with time zone,
	"qualified_at" timestamp with time zone,
	CONSTRAINT "leads_status_check" CHECK ("leads"."status" IN ('imported','dropped','qualified','disqualified')),
	CONSTRAINT "leads_drop_reason_check" CHECK ("leads"."drop_reason" IS NULL OR "leads"."drop_reason" IN ('blank_email','malformed_email','duplicate_email','personal_email','domain_mismatch')),
	CONSTRAINT "leads_company_fit_check" CHECK ("leads"."company_fit" IS NULL OR "leads"."company_fit" IN ('fit','no_fit','error')),
	CONSTRAINT "leads_title_fit_check" CHECK ("leads"."title_fit" IS NULL OR "leads"."title_fit" IN ('fit','no_fit','error'))
);
--> statement-breakpoint
CREATE TABLE "processing_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"batch_index" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"item_keys" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"locked_by" text,
	"locked_until" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processing_batches_stage_check" CHECK ("processing_batches"."stage" IN ('company_fit','title_fit')),
	CONSTRAINT "processing_batches_status_check" CHECK ("processing_batches"."status" IN ('pending','running','completed','failed'))
);
--> statement-breakpoint
CREATE TABLE "processing_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"batch_index" integer,
	"item_key" text,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "processing_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"stage" text DEFAULT 'import' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"total_items" integer DEFAULT 0 NOT NULL,
	"processed_items" integer DEFAULT 0 NOT NULL,
	"failed_items" integer DEFAULT 0 NOT NULL,
	"last_batch" integer DEFAULT 0 NOT NULL,
	"locked_by" text,
	"locked_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processing_jobs_campaign_id_unique" UNIQUE("campaign_id")
);
--> statement-breakpoint
CREATE TABLE "prompt_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"version" integer NOT NULL,
	"body" text NOT NULL,
	"generated_body" text NOT NULL,
	"is_edited" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_versions_kind_check" CHECK ("prompt_versions"."kind" IN ('company_fit','title_fit'))
);
--> statement-breakpoint
CREATE TABLE "title_fit_cache" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"title_key" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"fit" text NOT NULL,
	"reason" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_fit_cache_fit_check" CHECK ("title_fit_cache"."fit" IN ('fit','no_fit'))
);
--> statement-breakpoint
ALTER TABLE "campaign_files" ADD CONSTRAINT "campaign_files_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_stats" ADD CONSTRAINT "campaign_stats_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_fit_cache" ADD CONSTRAINT "company_fit_cache_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icp_documents" ADD CONSTRAINT "icp_documents_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_chunks" ADD CONSTRAINT "import_chunks_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_errors" ADD CONSTRAINT "import_errors_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processing_batches" ADD CONSTRAINT "processing_batches_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processing_errors" ADD CONSTRAINT "processing_errors_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processing_jobs" ADD CONSTRAINT "processing_jobs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_versions" ADD CONSTRAINT "prompt_versions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_fit_cache" ADD CONSTRAINT "title_fit_cache_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_files_campaign_idx" ON "campaign_files" USING btree ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "company_fit_cache_unique_idx" ON "company_fit_cache" USING btree ("campaign_id","company_key","prompt_version");--> statement-breakpoint
CREATE UNIQUE INDEX "import_chunks_campaign_idx" ON "import_chunks" USING btree ("campaign_id","chunk_index");--> statement-breakpoint
CREATE INDEX "import_errors_campaign_idx" ON "import_errors" USING btree ("campaign_id","row_number");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_campaign_row_unique_idx" ON "leads" USING btree ("campaign_id","row_number");--> statement-breakpoint
CREATE INDEX "leads_campaign_status_idx" ON "leads" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "leads_campaign_email_idx" ON "leads" USING btree ("campaign_id","normalized_email");--> statement-breakpoint
CREATE INDEX "leads_campaign_fit_idx" ON "leads" USING btree ("campaign_id","company_fit","title_fit");--> statement-breakpoint
CREATE INDEX "leads_campaign_company_key_idx" ON "leads" USING btree ("campaign_id","company_key");--> statement-breakpoint
CREATE INDEX "leads_campaign_title_key_idx" ON "leads" USING btree ("campaign_id","title_key");--> statement-breakpoint
CREATE UNIQUE INDEX "processing_batches_unique_idx" ON "processing_batches" USING btree ("campaign_id","stage","batch_index");--> statement-breakpoint
CREATE INDEX "processing_batches_claim_idx" ON "processing_batches" USING btree ("campaign_id","stage","status");--> statement-breakpoint
CREATE INDEX "processing_errors_campaign_idx" ON "processing_errors" USING btree ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_versions_unique_idx" ON "prompt_versions" USING btree ("campaign_id","kind","version");--> statement-breakpoint
CREATE UNIQUE INDEX "title_fit_cache_unique_idx" ON "title_fit_cache" USING btree ("campaign_id","title_key","prompt_version");