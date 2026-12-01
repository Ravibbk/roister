export interface CampaignStatsRow {
  campaignId: string;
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
