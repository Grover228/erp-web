export type AssetAssessmentInput = { value: string; date: string; note: string };
export type AssetAssessmentFields = {
  assessed_resale_value: number | null;
  assessment_date: string | null;
  assessment_note: string | null;
};
export function parseAssetAssessment(input: AssetAssessmentInput): AssetAssessmentFields;
