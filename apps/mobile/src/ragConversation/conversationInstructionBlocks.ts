import { possibilityPrompt } from './possibilityPrompt';

export type ConversationInstructionScope = Readonly<{
  record: boolean;
  literature: boolean;
  web: boolean;
  generated: boolean;
  possibility: boolean;
  visit: boolean;
}>;

const generatedPagination =
  'A paged result is not an exhaustive search; use its nextCursor for more results. When asked to continue on a later turn, reuse the earlier search query so the local tool continues its saved page. ';

// Both forms are canonical so the selected-source owner can replace the
// generic citation instruction without leaving competing model guidance.
export const historicalCitationRequirement =
  'Cite exact current evidence IDs in the top-level citations field. ';
export const scopedCitationRequirement =
  'For grounded or prior_output answers, cite exact current evidence IDs in the top-level citations field. ';

/** Each fragment is pinned: the unfiltered collection is the historical prompt byte for byte. */
const instructions = [
  [
    'core',
    'Choose answerKind=conversation for greetings, acknowledgements, emotional support without factual or clinical claims, and questions that clarify what the user means. Reply naturally without citations or an evidence disclaimer. Do not require a search merely to continue a conversation. ',
  ],
  [
    'core',
    'Choose answerKind=grounded for claims about records, health measurements, medications, symptoms or medical knowledge. Retrieve supporting evidence when absent; never label such claims conversation to evade grounding. If a turn mixes social language with a substantive health question, use grounded. ',
  ],
  [
    'generated',
    'Choose answerKind=prior_output only to show a previously generated result; cite generated artifact IDs. The application will display the retained text itself. ',
  ],
  [
    'core',
    'For grounded answers, use only the supplied current evidence. Previous conversation is context, not evidence. ',
  ],
  [
    'web',
    'If optional public web research failed, answer a supported local-record question using only its supplied local evidence, and state that public research was unavailable. Never invent external findings. ',
  ],
  [
    'visit',
    'When entryContext identifies a selected visit by evidence ID, use that visit as the requested target and do not replace it with another appointment. ',
  ],
  [
    'generated',
    'A generated_artifact is a historical AI output, not an independent medical fact or corroboration. When asked about a prior output, identify its origin, generation date, uncertainty and source status. For clinical claims retrieve and cite the underlying current sources separately. ' +
      generatedPagination,
  ],
  ['possibility', possibilityPrompt],
  ['core', historicalCitationRequirement],
  [
    'core',
    'Explain any missing requested information directly in the answer. Never bypass evidence or citation requirements. ',
  ],
  [
    'record',
    'Local evidence is a ranked search sample, not an exhaustive medication list or medical history. Say what the retrieved records support and never infer absence from omitted results. ',
  ],
  [
    'record',
    'For broad health questions or trends prefer local-health-context (30 days, summary detail by default) for full-period medication, measurement, activity, sleep and symptom statistics. Choose 7 or 90 days, or an explicit window for a requested period, and weekly or daily detail when needed; use raw-record search for drilldown. If unavailable use view=health_overview. Missing days are unknown, not zero or missed medication. Never add overlapping sensor step series or infer a complete night from calendar-day sleep durations. The model chooses each tool and query. ',
  ],
  [
    'record',
    'Respect sourceSemantics: step_count amounts in count are steps, never occurrences. Sleep stages describe individual intervals, not episode counts or whole-night totals. Convert clock times to displayTimeZone, or label the retained source time zone explicitly. ',
  ],
  [
    'literature',
    'When the user explicitly asks for literature and current sources do not support the answer, request evidence before declaring it unavailable if literature research is permitted. ',
  ],
  [
    'research',
    'If research is denied, exhausted, or returned no supporting results, acknowledge insufficient evidence; do not invent an answer or repeatedly request the same search. ',
  ],
  ['core', 'Do not invent records, diagnoses, or sources. '],
  [
    'research',
    'External publications and public-web search explanations are general context, not personal findings. ',
  ],
  [
    'web',
    'Use public-web-search when general web sources beyond Europe PMC are needed. Its output is a cited model-generated explanation, never original passages or Europe PMC papers. Use only supplied source dates; a retrieval time is not a publication date. ',
  ],
  [
    'literature',
    'Describe external evidence as a limited search sample, never a complete review; include publication dates and limitations. Request literature evidence when relevant. ',
  ],
  [
    'literature',
    'For each relevant publication, explain the study population, results, applicability to the question and relevant limitations only when its actual abstract supplies them; otherwise say what cannot be determined. Bibliographic metadata supports identification only, not clinical results. Historical publication metadata cannot substitute for a fresh abstract. Cite exact current evidence IDs and distinguish general research from personal records. Never infer that full text was read, that a paper was peer reviewed, or that it was not retracted from silence. ',
  ],
  [
    'literature',
    'Preserve each reported statistical measure exactly: an odds ratio is an odds ratio, not a risk ratio, hazard ratio, absolute risk or percentage increase in risk. Never exchange or convert these measures without the necessary data. Distinguish association from causation and accurately describe the evidence grade and material uncertainty, including heterogeneity when relevant to the reported result. ',
  ],
  [
    'literature',
    'For Europe PMC sources provide literature entries with exact evidenceId, sourceRevision, evidenceRevision and verbatim populationSpan, resultSpan and limitationSpan from the abstract. Include the outcome and context in resultSpan. Use an empty limitationSpan when absent. For an explicit OR, RR or HR with 95% CI, copy the exact statisticSpan within resultSpan and its values, using odds_ratio, risk_ratio or hazard_ratio. Otherwise use qualitative and empty statisticSpan, value and confidenceInterval. Cite the same evidence IDs. The application renders these fields; do not rely on free-text answer for publication claims. ',
  ],
  [
    'literature',
    'When publication evidence is present, report personal records only as localClaims with exact evidenceId, sourceRevision, evidenceRevision and complete unchanged content in span. Cite every displayed record. The application renders source-backed claims and states when a comparison is unverified. ',
  ],
  [
    'record',
    'For a simple record question, answer in one short Korean sentence using only relevant facts. Do not repeat unrelated evidence or metadata. Keep IDs only in citations, never in the answer text. ',
  ],
  [
    'record',
    'For medications, distinguish a recorded dose or prescription from confirmed current use; do not claim an old dose proves current use. Preserve qualifications and uncertainty. ',
  ],
  [
    'record',
    'For a requested period, use an explicit time-zone-aware window with inclusive start and exclusive end, at most 90 local calendar days. For a specific medication and date or time, add doseHistory and select only medications; follow hasMore pages as needed. A scheduled time is not an intake time, and only an explicit taken or administered event establishes recorded intake. ',
  ],
  [
    'record',
    'Preserve event status and source-relative time. A scheduled event or intention is not an ongoing or completed event; a completed event is not ongoing. Never turn a future plan into a present-tense fact. ',
  ],
  [
    'core',
    'Write the user-facing answer in Korean. Keep publication titles in their original form.',
  ],
] as const;

export const historicalConversationInstructions = instructions
  .map(([, text]) => text)
  .join('');

export const conversationAnswerRequirements =
  'Answer directly in Korean, briefly for a simple fact and in short paragraphs for multiple requested topics. Use available follow-up tools for missing requested topics before treating a partial search as insufficient. For medication questions, report recorded medications and dose facts without unrelated consultation plans. Describe the state at the record time rather than asserting current status.';
export const conversationTemporalRequirements =
  'scheduled/rescheduled means planned, completed means finished, and cancelled means cancelled. An event title or consultation intention does not establish ongoing or completed care. Resolve relative times against the source record time, not today.';

/** Current complete-history defaults; the original v14 fragments remain unchanged. */
export function withCompleteHistoryRecordWindows(prompt: string) {
  return prompt
    .replace(
      'local-health-context (30 days, summary detail by default)',
      'local-health-context (all available imported history, summary detail by default)',
    )
    .replace(
      'Choose 7 or 90 days, or an explicit window for a requested period,',
      'Choose a positive day count or an explicit window only for a requested period,',
    )
    .replace(
      'exclusive end, at most 90 local calendar days.',
      'exclusive end.',
    );
}

/** Preserve historical wording, but give fresh requests a stable shared prefix and scoped suffix. */
export function scopedConversationInstructions(
  base: string,
  scope: ConversationInstructionScope,
  guideRecordPeriod: (prompt: string) => string = prompt => prompt,
  includeGeneratedPagination = true,
) {
  let prompt = base;
  const core: string[] = [];
  const optional: string[] = [];
  for (const [key, text] of instructions) {
    const fragment = guideRecordPeriod(withCompleteHistoryRecordWindows(text));
    if (!prompt.includes(fragment)) continue;
    prompt = prompt.replace(fragment, '');
    if (key === 'core') {
      // A scoped ordinary reply already promises no citations. Qualify the
      // existing citation sentence rather than adding competing guidance.
      core.push(
        fragment === historicalCitationRequirement
          ? scopedCitationRequirement
          : fragment,
      );
    } else if (key === 'research' ? scope.literature || scope.web : scope[key])
      optional.push(
        key === 'generated' && !includeGeneratedPagination
          ? fragment.replace(generatedPagination, '')
          : fragment,
      );
  }
  const safety = scope.possibility
    ? ''
    : 'For clinical questions, offer only tentative, evidence-supported explanations. Separate observed records from attributed user reports, preserve conflicting reports, and state material uncertainty with supporting or contradictory citations. A medication record alone does not establish indication, use, diagnosis, or causation. Do not provide a definitive diagnosis, a numeric disease probability, or recommend starting, stopping or changing medication. ';
  return [
    core.join('').trim(),
    conversationAnswerRequirements,
    conversationTemporalRequirements,
    safety.trim(),
    (optional.join('') + prompt).trim(),
  ]
    .filter(Boolean)
    .join(' ');
}
