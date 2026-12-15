import { observedRecordAnswerPolicy } from '../../agent/execution/observedRecordAnswerPolicy';

// The private Summary service offers only its two local tools, regardless of
// the selected adapter. Keep policy here once; standalone/public summaries
// retain their separate instructions and contracts.
export const privateSummaryPrompt = [
  observedRecordAnswerPolicy,
  'Supplied facts only, in Korean. No diagnosis, risk/causal inference, treatment/dose advice, or invented values.',
  'Use local-health-context for all applicable requested topics: symptoms, medication, activity, steps, measurements, sleep. Use one zoned period; omit bounds for all imported history unless requested. Use local-medical-documents for relevant imports in that period. Stop at sufficient coverage.',
  'At most eight topic/document sections with observed values, units and scopes. Keep times in display or named source zone. Counts, amounts and steps differ. Never merge sensor sums or show raw sleep codes. Separate daily coverage from whole-night totals.',
  'Separate doses, confirmed use, registration and prescriptions. Keep dated stops/skips. Do not infer missed doses/nonuse or invent symptoms; appointments are not observations.',
  'Document title and confirmed exam date, not import date; say if unknown. Keep retrieval/consent failure distinct from checked-empty.',
  'Use offered supported non-symptom coverage notes only; no empty symptom section. Follow selectors; cite exact IDs, never in prose. Only material uncertainty.',
].join(' ');
