import type { IcpSettings, StageTimings } from "@/lib/db/schema";

export interface CampaignDetail {
  id: string;
  name: string;
  status: string;
  currentStage: string;
  pauseRequested: boolean;
  stopRequested: boolean;
  icpSettings: IcpSettings | null;
  activeCompanyPromptVersion: number | null;
  activeTitlePromptVersion: number | null;
  totalLlmCalls: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  stageTimings: StageTimings;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignStatsData {
  totalImported: number;
  droppedBlankEmail: number;
  droppedMalformedEmail: number;
  droppedDuplicateEmail: number;
  remainingAfterPreprocessing: number;
  distinctCompaniesTotal: number;
  distinctCompaniesScored: number;
  companyFitCount: number;
  companyNoFitCount: number;
  companyErrorCount: number;
  distinctTitlesTotal: number;
  distinctTitlesScored: number;
  titleFitCount: number;
  titleNoFitCount: number;
  titleErrorCount: number;
  droppedPersonalEmail: number;
  droppedDomainMismatch: number;
  finalQualified: number;
  importErrorCount: number;
  modelErrorCount: number;
}

export interface PromptVersionData {
  id: string;
  kind: "company_fit" | "title_fit";
  version: number;
  body: string;
  generatedBody: string;
  isEdited: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface CampaignFileData {
  id: string;
  kind: "leads_csv" | "icp_pdf";
  filename: string;
  mimeType: string;
  byteSize: number;
  rowCount: number | null;
  createdAt: string;
}

export interface BatchProgressItem {
  stage: string;
  total: number;
  completed: number;
  failed: number;
}

export interface CampaignDetailResponse {
  campaign: CampaignDetail;
  stats: CampaignStatsData | null;
  icpDocument: {
    filename: string;
    byteSize: number;
    extractedText: string;
    settings: IcpSettings | null;
    createdAt: string;
  } | null;
  files: CampaignFileData[];
  prompts: PromptVersionData[];
  evaluatedPromptVersions: {
    companyFit: number | null;
    titleFit: number | null;
  };
  batchProgress: BatchProgressItem[];
  recentProcessingErrors: Array<{
    id: string;
    stage: string;
    batchIndex: number | null;
    itemKey: string | null;
    message: string;
    createdAt: string;
  }>;
}
