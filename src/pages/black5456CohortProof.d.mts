export type CohortSize=54|56;
export const COHORT_ACTIONS: Readonly<Record<CohortSize,string>>;
export function availableExtraSizes(cap:unknown):CohortSize[];
export function validateNewCohort(v:unknown,size:CohortSize):boolean;
