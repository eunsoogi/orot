import {
  readMealCitationFacts,
  readVisitQuestionRevision,
  type RecordRepository,
  type RecordWriter,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { parseConversationLocator } from '../agent/visitQuestions/conversationEvidence';
import { localEvidenceFingerprint } from '../agent/visitQuestions/evidence';
import { savedSpanId } from '../agent/visitQuestions/savedSpanReference';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import { loadSavedVisitQuestionState } from '../aiFeatures/integration/savedVisitQuestions';
import { registerSavedSpanCitation } from '../aiFeatures/integration/savedVisitQuestionCitation';
import { mealModelFact } from '../healthEvidence/mealRecordEvidence';
import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';
import type { SavedVisitSourceTarget } from './types';
import type { ConversationVisibilityChange } from '../storage/conversationVisibilityEvents';
import { protectedDatabaseOwnerIdentity } from '../storage/protectedReadLease';

export type UnrelatedVisitConversationNotice = (
  sessionId?: string,
  change?: ConversationVisibilityChange,
  databaseOwner?: object,
) => boolean;

const unavailable = { status: 'unavailable' } as const;
// Keep the discriminant in the returned union; no locator or source contents
// cross navigation, and only these two existing citation types get Records links.
export function savedVisitRecordsTarget(
  reference: ReturnType<LocalEvidenceReferenceRegistry['resolve']>,
) {
  const spanId = savedSpanId(reference);
  if (spanId) return { spanId } as const;
  const source = reference && parseConversationLocator(reference.locator);
  if (source?.kind === 'meal_record')
    return {
      savedConversation: {
        kind: source.kind,
        id: source.id,
        revision: source.revision,
      },
    } as const;
}

export type SavedVisitRecordsDependencies = {
  data: typeof import('../aiFeatures/integration/localData').openAiFeatureLocalData;
  records: typeof import('../storage/secureDatabase').openLocalStorage;
};

/** The settled Records catalog has already stamped each saved member. Using
 * the per-question counter (not the entire group) rejects a rewritten or
 * deleted/reinserted ID without invalidating an unrelated sibling. */
export function savedVisitCatalogVersions(serialized?: string) {
  if (!serialized) return new Map<string, string>();
  try {
    const entries: unknown = JSON.parse(serialized);
    if (!Array.isArray(entries)) return new Map<string, string>();
    const versions = new Map<string, string>();
    for (const entry of entries) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        typeof entry[0] !== 'string' ||
        versions.has(entry[0]) ||
        typeof entry[1] !== 'number' ||
        !Number.isSafeInteger(entry[1]) ||
        entry[1] <= 0
      )
        return new Map<string, string>();
      versions.set(entry[0], `v1:${entry[1]}`);
    }
    return versions;
  } catch {
    return new Map<string, string>();
  }
}

/** Ownership belongs to the exact canonical database and record repository,
 * not to a same-looking report or a later connection. */
export function isCurrentVisitRecords(
  database: SqlDatabase,
  records: RecordRepository,
) {
  if (currentCanonicalEvidenceOwner() !== database) return false;
  const { isCurrentLocalRecordRepository } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  return isCurrentLocalRecordRepository(records);
}

/** Run only under the active selected Records child. The authoring/model
 * reader still requires the original source revision; this display may show a
 * later edit of the same visible record, never a replacement source. */
export function createSavedVisitRecordsSource(
  database: SqlDatabase,
  dependencies: SavedVisitRecordsDependencies,
  owns?: (database: SqlDatabase) => boolean,
) {
  return async (
    { turnId, visitQuestion }: SavedVisitSourceTarget,
    signal: AbortSignal,
    selected: () => boolean,
  ) => {
    const admitted = () =>
      !signal.aborted &&
      selected() &&
      owns?.(database) === true &&
      currentCanonicalEvidenceOwner() === database;
    if (!admitted()) return;
    const records = await dependencies.records();
    const current = () =>
      admitted() && isCurrentVisitRecords(database, records);
    const exact = async (
      repository: RecordWriter = records,
      sql: SqlExecutor = database,
      reading: AbortSignal = signal,
    ) => {
      const allows = () => !reading.aborted && current();
      if (!allows()) return false;
      const row = await repository.get('visit_question', visitQuestion.id);
      if (
        !allows() ||
        !row ||
        row.appointmentId !== turnId ||
        localEvidenceFingerprint(row) !== visitQuestion.revision
      )
        return false;
      return (
        (await readVisitQuestionRevision(sql, visitQuestion.id)) ===
          visitQuestion.version && allows()
      );
    };
    if (!(await exact())) return;

    const registry = new LocalEvidenceReferenceRegistry();
    const saved = await loadSavedVisitQuestionState({
      appointmentId: turnId,
      records,
      registry,
      currentReadOnly: current,
    });
    if (!current() || saved.status !== 'ready') return;
    const question = saved.questions.find(
      q =>
        q.identity.id === visitQuestion.id &&
        q.identity.expectedRevision === visitQuestion.revision,
    );
    const match = question?.citations.find(ref => {
      const candidate = savedVisitRecordsTarget(registry.resolve(ref));
      return 'spanId' in visitQuestion
        ? candidate?.spanId === visitQuestion.spanId
        : candidate?.savedConversation?.kind ===
            visitQuestion.savedConversation.kind &&
            candidate.savedConversation.id ===
              visitQuestion.savedConversation.id &&
            candidate.savedConversation.revision ===
              visitQuestion.savedConversation.revision;
    });
    const reference = match && registry.resolve(match);
    if (!reference || !current()) return;
    const meal =
      'savedConversation' in visitQuestion
        ? parseConversationLocator(reference.locator)
        : undefined;
    if (!('spanId' in visitQuestion) && meal?.kind !== 'meal_record') return;

    // Only a settled local-meal-only projection can prove independence from
    // a scoped conversation visibility change. No evidence or permissions are
    // transferred by this witness; missing ownership stays conservative.
    const noticeOwner = protectedDatabaseOwnerIdentity(database);
    const independentMeals =
      meal?.kind === 'meal_record' &&
      !saved.generatedSessions?.length &&
      saved.questions.every(
        item =>
          !item.legacySource &&
          !item.generatedArtifactContext?.length &&
          item.citations.length > 0 &&
          item.citations.every(citation =>
            Boolean(
              savedVisitRecordsTarget(registry.resolve(citation))
                ?.savedConversation,
            ),
          ),
      );
    const unrelatedNotice: UnrelatedVisitConversationNotice | undefined =
      noticeOwner && independentMeals
        ? (session, change, owner) =>
            current() &&
            owner === noticeOwner &&
            protectedDatabaseOwnerIdentity(database) === noticeOwner &&
            typeof session === 'string' &&
            session.length > 0 &&
            session.length <= 200 &&
            session.trim() === session &&
            (change === 'hidden' || change === 'restored')
        : undefined;
    return {
      reference,
      ownerCurrent: current,
      unrelatedNotice,
      async read(reading: AbortSignal): Promise<EvidenceSourceReadResult> {
        if (!(await exact(records, database, reading))) return unavailable;
        if (meal && meal.kind === 'meal_record') {
          return records.transaction<EvidenceSourceReadResult>(
            async (repo, tx) => {
              if (!tx || !(await exact(repo, tx, reading))) return unavailable;
              const facts = await readMealCitationFacts(tx, meal.id);
              if (reading.aborted || !current()) return unavailable;
              return facts
                ? {
                    status: 'available',
                    document: {
                      sourceKind: 'conversation_evidence',
                      source: { ...meal, occurredAt: facts.occurredAt },
                      meal: mealModelFact(facts),
                    },
                  }
                : { status: 'missing' };
            },
          );
        }
        if (!('spanId' in visitQuestion)) return unavailable;
        const data = await dependencies.data();
        if (
          data.isCurrentDatabase?.() !== true ||
          !(await exact(records, database, reading))
        )
          return unavailable;
        const alias = registerSavedSpanCitation({
          registry,
          records,
          sourceReader: data.repository,
          spanId: visitQuestion.spanId,
        });
        const document = await registry.readSource(alias, reading);
        return data.isCurrentDatabase?.() === true &&
          (await exact(records, database, reading))
          ? document
          : unavailable;
      },
    };
  };
}
