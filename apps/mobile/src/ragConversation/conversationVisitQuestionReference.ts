import type { EvidenceReference } from '@orot/agent-runtime';
import type { NextVisitQuestion } from '../nextVisitQuestions/types';
import type { VisitQuestionEvidenceItem } from '../agent/visitQuestions/taskContract';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';

/** A retained turn refers to its visit; the prepared questions remain in their own repository. */
export interface ConversationVisitQuestionReference {
  readonly appointmentId: string;
  readonly source: EvidenceReference;
  readonly candidates: readonly NextVisitQuestion<VisitQuestionEvidenceItem>[];
}

const MAX_CANDIDATES = 5;
const MAX_CITATIONS = 3;
const MAX_TEXT_LENGTH = 2000;
const MAX_CONTENT_LENGTH = 8000;

const V1_TOP_KEYS = new Set(['appointmentId', 'source', 'candidates']);
const V2_TOP_KEYS = new Set([
  'version',
  'appointmentId',
  'source',
  'backgroundEvidence',
  'candidates',
]);
const BASE_CANDIDATE_KEYS = [
  'identity',
  'kind',
  'questionText',
  'rationale',
  'priority',
  'citations',
];
const V1_CANDIDATE_KEYS = new Set([
  ...BASE_CANDIDATE_KEYS,
  'generatedArtifactContext',
]);
const V2_CANDIDATE_KEYS = new Set([
  ...BASE_CANDIDATE_KEYS,
  'backgroundEvidenceRefs',
]);

export function isVisitRecord(
  value: unknown,
): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isValidEvidenceItem(
  value: unknown,
  requireGenerated = false,
): value is VisitQuestionEvidenceItem {
  if (!isVisitRecord(value)) return false;
  if (
    typeof value.content !== 'string' ||
    value.content.length > MAX_CONTENT_LENGTH
  )
    return false;
  if (requireGenerated && value.sourceKind !== 'generated_artifact')
    return false;
  return true;
}

/** Parse both versioned (normalized) and legacy unversioned Visit Questions payloads,
 * returning the reconstructed in-memory reference alongside any v2 background collection. */
export function parseConversationVisitQuestionReferenceWithBackground(
  value: unknown,
): {
  readonly visit: ConversationVisitQuestionReference;
  readonly backgroundEvidence: readonly VisitQuestionEvidenceItem[];
} | null {
  if (!isVisitRecord(value)) return null;
  const isV2 = value.version === 2;
  if (value.version !== undefined && !isV2) return null;
  const allowedTop = isV2 ? V2_TOP_KEYS : V1_TOP_KEYS;
  if (
    Object.keys(value).some(key => !allowedTop.has(key)) ||
    typeof value.appointmentId !== 'string' ||
    !value.appointmentId ||
    value.appointmentId.length > 256 ||
    value.appointmentId.trim() !== value.appointmentId ||
    !isVisitRecord(value.source) ||
    !Array.isArray(value.candidates) ||
    value.candidates.length > MAX_CANDIDATES
  )
    return null;

  const source = value.source;
  if (
    source.sourceKind !== 'personal_record' ||
    source.sourceId !== value.appointmentId ||
    source.evidenceId !== value.appointmentId
  )
    return null;

  let backgroundEvidence: VisitQuestionEvidenceItem[] = [];
  if (isV2) {
    if (!Array.isArray(value.backgroundEvidence)) return null;
    const seen = new Set<string>();
    for (const entry of value.backgroundEvidence) {
      if (!isValidEvidenceItem(entry, true)) return null;
      const key = stableJson(entry);
      if (seen.has(key)) return null;
      seen.add(key);
    }
    backgroundEvidence =
      value.backgroundEvidence as VisitQuestionEvidenceItem[];
  }

  const allowedCandidate = isV2 ? V2_CANDIDATE_KEYS : V1_CANDIDATE_KEYS;
  const ids = new Set<string>();
  const candidates: NextVisitQuestion<VisitQuestionEvidenceItem>[] = [];
  for (const candidate of value.candidates) {
    if (!isVisitRecord(candidate)) return null;
    const identity = candidate.identity;
    if (
      Object.keys(candidate).some(key => !allowedCandidate.has(key)) ||
      !isVisitRecord(identity) ||
      Object.keys(identity).some(key => key !== 'id') ||
      typeof identity.id !== 'string' ||
      !identity.id ||
      identity.id.length > 256 ||
      identity.id.trim() !== identity.id ||
      ids.has(identity.id) ||
      typeof candidate.questionText !== 'string' ||
      !candidate.questionText.trim() ||
      candidate.questionText.length > MAX_TEXT_LENGTH ||
      typeof candidate.rationale !== 'string' ||
      candidate.rationale.length > MAX_TEXT_LENGTH ||
      !['routine', 'important'].includes(String(candidate.priority)) ||
      (candidate.kind !== undefined &&
        !['confirmed_fact', 'clarification'].includes(String(candidate.kind)))
    )
      return null;
    ids.add(identity.id);

    if (
      !Array.isArray(candidate.citations) ||
      candidate.citations.length > MAX_CITATIONS ||
      candidate.citations.some(ref => !isValidEvidenceItem(ref))
    )
      return null;

    if (isV2) {
      const refs = candidate.backgroundEvidenceRefs;
      let context: VisitQuestionEvidenceItem[] | undefined;
      if (refs !== undefined) {
        if (
          !Array.isArray(refs) ||
          refs.some(
            index =>
              typeof index !== 'number' ||
              !Number.isSafeInteger(index) ||
              index < 0 ||
              index >= backgroundEvidence.length,
          ) ||
          new Set(refs).size !== refs.length
        )
          return null;
        if (refs.length > 0)
          context = refs.map(index => backgroundEvidence[index as number]);
      }
      candidates.push({
        identity: { id: identity.id },
        ...(candidate.kind !== undefined
          ? { kind: candidate.kind as 'confirmed_fact' | 'clarification' }
          : {}),
        questionText: candidate.questionText,
        rationale: candidate.rationale,
        priority: candidate.priority as 'routine' | 'important',
        citations: candidate.citations as VisitQuestionEvidenceItem[],
        ...(context ? { generatedArtifactContext: context } : {}),
      });
    } else {
      const bg = candidate.generatedArtifactContext ?? [];
      if (!Array.isArray(bg) || bg.some(ref => !isValidEvidenceItem(ref)))
        return null;
    }
  }

  const visit = isV2
    ? ({
        appointmentId: value.appointmentId,
        source: value.source as unknown as EvidenceReference,
        candidates,
      } satisfies ConversationVisitQuestionReference)
    : (value as unknown as ConversationVisitQuestionReference);
  return { visit, backgroundEvidence };
}

/** Stored turn metadata is untrusted and must identify an exact, source-backed appointment. */
export function parseConversationVisitQuestionReference(
  value: unknown,
): ConversationVisitQuestionReference | null {
  return (
    parseConversationVisitQuestionReferenceWithBackground(value)?.visit ?? null
  );
}
