import type {AdultSize} from './adultHistoricalWithdrawalReview.mjs';
export type SampleBucket={date:string;count:number};
export type SampleEvent={operationType:string;dateBucket:string;count:number};
export type AggregationSample={size:AdultSize;checkedAt:string;confirmedSamples:number;codesWithHistory:number;sourceDateBuckets:SampleBucket[];events:SampleEvent[];distinctParents:number;parentDigest:string|null;hasHistoricalAggregation:boolean;sampleOnly:true;legalReady:false};
export const SAMPLE_SCOPES:Readonly<Record<AdultSize,Readonly<{size:AdultSize;action:string;expected:number;buckets:readonly SampleBucket[]}>>>;
export const EVENT_LABELS:Readonly<Record<string,string>>;
export function aggregationSampleCapabilities(r:unknown):AdultSize[];
export function validateAggregationSample(r:unknown,size:AdultSize,now?:number):AggregationSample|null;
