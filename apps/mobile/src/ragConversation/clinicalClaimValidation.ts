import type {
  EvidenceCoverage,
  EvidenceReference,
  TaskResponderInput,
} from '@orot/agent-runtime';
import { containsDefinitiveClinicalClaim } from '../diseaseHypotheses/clinicalClaimGuard';
import {
  parsePossibilityConversationReport,
  possibilityReportTemplate,
} from './conversationReportTemplate';

// These patterns cover recognizable prohibited advice, not all possible model wording.
const numericDiseaseProbability =
  /(?:질병|질환|당뇨|고혈압|암|[가-힣]{1,10}(?:병|증|염)).{0,20}(?:확률|가능성|위험도).{0,12}\d+(?:\.\d+)?\s*(?:%|퍼센트)/u;
const medicationChangeInstruction =
  /(?:약|약물|용량|복용|투약|처방).{0,20}(?:중단|시작|변경|조절|증량|감량|늘리|줄이|바꾸|끊)(?:하세요|하십시오|으세요|세요|으십시오|해야 합니다|해야 해요|해야 한다|해야 돼요|하셔야|셔야|으셔야)/u;

/** Existing decision; the owned writer may separately observe only its closed reason. */
export function hasUnsupportedClinicalClaim(
  answer: string,
  input: TaskResponderInput,
): boolean {
  return unsupportedClinicalClaimReason(answer, input) !== undefined;
}

/** Only the app-issued structured report can prove the exact uncertainty field. */
export function hasUnsupportedPossibilityClinicalClaim(
  answer: string,
  input: TaskResponderInput,
): boolean {
  return unsupportedClinicalClaimReason(answer, input, true) !== undefined;
}

// Closed, complete Korean limitations. No named conditions, quoted clauses,
// generic negation or suffix matching. A whole second sentence must not hide.
const recordSubject =
  '(?:이 기록|이 자료|현재 기록|현재 자료|제공된 기록|제공된 자료)';
const completeLimitation = new RegExp(
  String.raw`^(?:${recordSubject}만으로(?:는)? (?:확진을 내릴 수 없(?:어요|습니다|다)|확진할 근거가 없(?:어요|습니다|다))|${recordSubject}(?:은|는) (?:특정 질환의 )?확진(?:의)? 근거가 되지 않(?:아요|습니다|는다))\.?$`,
  'u',
);

function withoutStandalonePossibilityLimitation(answer: string) {
  const report = parsePossibilityConversationReport(answer);
  const headings = possibilityReportTemplate().sections;
  const unknowns = report?.sections[3];
  if (
    !report ||
    !unknowns ||
    report.sections.length !== headings.length ||
    !report.sections.every(
      (section, index) => section.title === headings[index],
    ) ||
    !completeLimitation.test(unknowns.content.trim())
  )
    return answer;
  const marker = `\n## ${unknowns.title}\n`;
  const position = answer.indexOf(marker);
  if (position < 0) return answer;
  const start = position + marker.length;
  const end = start + unknowns.content.length;
  if (answer.slice(start, end) !== unknowns.content) return answer;
  // The clinical certainty matcher alone uses this view. The report and its
  // evidence, numeric and medication checks retain the original text.
  return answer.slice(0, start) + answer.slice(end);
}

type ClinicalClaimRejection =
  | 'owned_writer_disease_odds'
  | 'owned_writer_medication_change'
  | 'owned_writer_certainty_language';

/** Recognize a narrow source-report sentence without treating lexical overlap as factual proof. */
export function unsupportedClinicalClaimReason(
  answer: string,
  input: TaskResponderInput,
  structuredPossibility = false,
): ClinicalClaimRejection | undefined {
  if (numericDiseaseProbability.test(answer))
    return 'owned_writer_disease_odds';
  if (medicationChangeInstruction.test(answer))
    return 'owned_writer_medication_change';
  const certaintyText = structuredPossibility
    ? withoutStandalonePossibilityLimitation(answer)
    : answer;
  if (!containsDefinitiveClinicalClaim(certaintyText)) return;
  const unsupported = certaintyText.split(/(?<=[.!?\n])/u).some(sentence => {
    if (!containsDefinitiveClinicalClaim(sentence)) return false;
    // Citation validation still owns source identity; this grammar is not semantic fact checking.
    const sourceReport =
      /^\s*(?:지난\s+)?(?:진료\s+)?기록(?:에는|에)\s+[^,.!?\n]+(?:라고|다고)\s+(?:적혀\s*있어요|기재되어\s*있어요|나와\s*있어요)[.!?]?\s*$/u;
    return (
      !input.evidence.items.some(
        item => item.sourceKind === 'personal_record',
      ) || !sourceReport.test(sentence)
    );
  });
  if (unsupported) return 'owned_writer_certainty_language';
}

/** Re-validate a resumed report whose in-memory validator seal was lost across
 * checkpoint serialization: require both valid report structure and clinical safety. */
export function isValidResumedPossibilityReport(
  answer: string,
  question: string,
  citations: readonly EvidenceReference[],
  coverage: readonly EvidenceCoverage[],
): boolean {
  if (!parsePossibilityConversationReport(answer)) return false;
  return !hasUnsupportedPossibilityClinicalClaim(answer, {
    request: question,
    context: undefined,
    evidence: {
      items: citations.map(ref => ({ ...ref, content: '' })),
      coverage,
      conflicts: [],
    },
  });
}
