import type { VisitQuestionEvidenceItem } from '../agent/visitQuestions/taskContract';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { referenceOnly } from '../diseaseHypotheses/resultValidation';
import {
  isVisitRecord,
  parseConversationVisitQuestionReferenceWithBackground,
  type ConversationVisitQuestionReference,
} from './conversationVisitQuestionReference';

/** Serialize newly retained Visit Questions with a deduplicated background-evidence table
 * when any candidate carries background AI results, keeping turns without background
 * context in the existing compact unversioned shape. */
export function serializeConversationVisitQuestionReference(
  visit: ConversationVisitQuestionReference,
) {
  if (
    !visit.candidates.some(
      candidate => candidate.generatedArtifactContext?.length,
    )
  )
    return visit;
  const backgroundEvidence: VisitQuestionEvidenceItem[] = [];
  const indexByKey = new Map<string, number>();
  const registerBackground = (item: VisitQuestionEvidenceItem): number => {
    const key = stableJson(item);
    const existing = indexByKey.get(key);
    if (existing !== undefined) return existing;
    const index = backgroundEvidence.length;
    backgroundEvidence.push(item);
    indexByKey.set(key, index);
    return index;
  };
  const candidates = visit.candidates.map(candidate => {
    const refs = candidate.generatedArtifactContext?.length
      ? Array.from(
          new Set(candidate.generatedArtifactContext.map(registerBackground)),
        )
      : undefined;
    return {
      identity: candidate.identity,
      ...(candidate.kind !== undefined ? { kind: candidate.kind } : {}),
      questionText: candidate.questionText,
      rationale: candidate.rationale,
      priority: candidate.priority,
      citations: candidate.citations,
      ...(refs ? { backgroundEvidenceRefs: refs } : {}),
    };
  });
  return {
    version: 2 as const,
    appointmentId: visit.appointmentId,
    source: visit.source,
    backgroundEvidence,
    candidates,
  };
}

/** Verify parsed Visit Questions (including any unreferenced v2 background entries)
 * against the authoritative captured sources of a conversation artifact. */
export function validateConversationVisitQuestionSources(
  rawVisitQuestions: unknown,
  sources: readonly Record<string, unknown>[],
): ConversationVisitQuestionReference | null {
  const parsed =
    parseConversationVisitQuestionReferenceWithBackground(rawVisitQuestions);
  if (!parsed) return null;
  const { visit, backgroundEvidence } = parsed;
  const appointmentRef = stableJson(visit.source);
  if (
    !sources.some(
      source =>
        stableJson(source.reference) === appointmentRef &&
        Array.isArray(source.records) &&
        source.records.some(
          record =>
            isVisitRecord(record) &&
            record.kind === 'appointment' &&
            record.id === visit.appointmentId,
        ),
    )
  )
    return null;

  const allSourceKeys = new Set<string>();
  const generatedSourceKeys = new Set<string>();
  for (const source of sources) {
    const key = stableJson(source.reference);
    allSourceKeys.add(key);
    if (
      isVisitRecord(source.reference) &&
      source.reference.sourceKind === 'generated_artifact'
    )
      generatedSourceKeys.add(key);
  }
  for (const entry of backgroundEvidence) {
    if (!generatedSourceKeys.has(stableJson(referenceOnly(entry)))) return null;
  }
  for (const question of visit.candidates) {
    for (const reference of [
      ...question.citations,
      ...(question.generatedArtifactContext ?? []),
    ]) {
      if (!allSourceKeys.has(stableJson(referenceOnly(reference)))) return null;
    }
  }
  return visit;
}
