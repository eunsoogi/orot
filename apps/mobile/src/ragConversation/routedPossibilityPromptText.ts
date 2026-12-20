/** Recorded task and tool prose; moving these declarations leaves deployed prompt bytes intact. */
export const compactRoutedPossibilityPrompt =
  'Korean. Cite exact support or contradictions. Distinguish observed/reported/possible. No diagnosis, odds or medication changes. History is context; retained AI uses prior_output. Ask rather than infer. Follow data tools; keep periods, units and event status. Unknown is not zero. No required document, photo or recording. Public queries never include private facts. Cite public findings separately; exact abstract spans, citations and localClaims, else qualitative. No inferred paper metadata or content. Optional web failure permits local answers; no repeats.';
export const narrowFinalResult =
  'JSON only: {"type":"result","value":{"answerKind":"grounded","answer":{"observations":"...","explanations":"...","evidence":"...","unknowns":"...","nextSteps":"..."}},"citations":["used evidenceId strings"]}. Include all five nonempty Korean body sections, no headings. Clarification or safety refusal: answerKind="conversation", answer is a string, citations=[]. Earlier output: answerKind="prior_output", answer is a string, citations link to its artifacts.';
export const narrowDocumentPolicy =
  ' For imported documents name title and confirmed exam date, otherwise say unconfirmed and keep separate from dated trends. Never substitute print, capture or import date. Copy supplied values and units exactly. Do not infer missing text, estimates or diagnoses.';
export const compactRoutedPossibilityToolDescriptions = Object.freeze({
  'local-health-context':
    'Read all imported health history by default. For a narrower period use positive local calendar days or explicit [fromInclusive,toExclusive) ISO instants with IANA zone; use requested calendar boundaries. Choose topics and summary, weekly or daily detail. Keep step sensors separate. Heart rate overlapping imported workouts marks timing only, not exercise, rest or cause. No HealthKit reads. For medication doseHistory use exact medicationName, page >=0 and pageSize 1–20; follow hasMore. Registration/schedule are not intake; absent events are unknown.',
  'local-medical-documents':
    'Read imported PDF/checkup, scan or photo excerpts for Disease Possibility once alongside health records, or on document requests. A broad query works: best excerpt per source first, up to 8, ranked by query then confirmed exam date. Use medical_document title, date and exact excerpt values/units; no estimates or diagnosis. Unknown exam date: name the title, say unconfirmed, separate from periods/trends/figures. Printed dates, import and capture time are not confirmed exam dates. Report coverage gaps that matter.',
} as const);
export const compactNativeCatalogDescriptions = Object.freeze({
  'local-health-context':
    'Read all imported health by default; narrow with positive local days or ISO [start,end) in IANA zone. Choose topics/detail. Separate step sensors; workout pulse overlap is timing, not exercise/rest/cause. No new HealthKit. Dose history: exact optional medicationName, page >=0, pageSize 1–20; follow hasMore. Schedule/registration ≠ intake; missing events unknown.',
  'local-personal-records':
    'Search local doses/registrations, measurements, activity, sleep, symptoms, visits, transcripts, user notes. No transcript/photo required. Imported docs: query by topic/test/title; returns title, confirmed exam date or unknown, import time, excerpt. Use health_overview for bounded recent cross-topic facts; otherwise query record types. Partial ≠ absent.',
  'local-reviewed-memory': 'Find relevant current reviewed local memory.',
  'local-medical-documents':
    'Imported PDF/checkup, scan/photo: read once with health or when requested. Broad query: best excerpt per source, up to 8 ranked by query then confirmed exam date. Name title/date; unconfirmed dates stay separate from periods/figures/comparisons. Printed/import/capture dates ≠ confirmed exam date. Exact values/units; no estimates or diagnosis. Report material gaps.',
  'local-generated-artifacts':
    'Saved AI summaries, daily reports and possibilities: historical, not clinical facts. Page with continuation token.',
  'local-conversation-artifacts':
    'Saved AI conversations: historical, not clinical facts. Page with continuation token.',
  'local-research-artifacts':
    'Retained public research: publication metadata only; generated web explanations are not original passages or facts. Page with continuation token.',
  'artifact-personal-source':
    'Open disclosed saved evidenceId; original personal source is revalidated.',
  'artifact-reviewed-memory-source':
    'Open disclosed saved evidenceId; original reviewed memory is revalidated.',
} as const);
