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
import { savedVisitRecordsTarget } from './savedVisitRecordsIdentity';
export {
  savedVisitRecordsTarget,
  savedVisitCatalogVersions,
} from './savedVisitRecordsIdentity';
import { openSavedVisitRecordsPeriod } from './readSavedVisitRecordsPeriod';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import { readForDisplay } from '../aiFeatures/integration/openAnswerSource';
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
export type SavedVisitRecordsDependencies = {
  data: typeof import('../aiFeatures/integration/localData').openAiFeatureLocalData;
  records: typeof import('../storage/secureDatabase').openLocalStorage;
};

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
    { turnId, visitQuestion: selectedQuestion }: SavedVisitSourceTarget,
    signal: AbortSignal,
    selected: () => boolean,
  ) => {
    const admitted = () =>
      !signal.aborted &&
      selected() &&
      owns?.(database) === true &&
      currentCanonicalEvidenceOwner() === database;
    if (!admitted()) return;
    // A delayed read cannot adopt caller mutations to the selected period.
    const visitQuestion =
      'savedPeriod' in selectedQuestion
        ? {
            ...selectedQuestion,
            savedPeriod: { ...selectedQuestion.savedPeriod },
          }
        : selectedQuestion;
    const records = await dependencies.records();
    const current = () =>
      admitted() && isCurrentVisitRecords(database, records);
    const exact = async (
      repository: RecordWriter = records,
      sql: SqlExecutor = database,
      reading: AbortSignal = signal,
    ) => {
      const allows = () => !reading.aborted && current();
      if (!allows()) return;
      const row = await repository.get('visit_question', visitQuestion.id);
      if (
        !allows() ||
        !row ||
        row.appointmentId !== turnId ||
        localEvidenceFingerprint(row) !== visitQuestion.revision
      )
        return;
      if (
        (await readVisitQuestionRevision(sql, visitQuestion.id)) ===
          visitQuestion.version &&
        allows()
      )
        return row;
    };
    if ('savedPeriod' in visitQuestion) {
      return openSavedVisitRecordsPeriod({
        database,
        records,
        exact,
        current,
        signal,
        target: visitQuestion.savedPeriod,
      });
    }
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
      // The device can be locked after the source was found.
      read: readForDisplay(async reading => {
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
        const document = await registry.readSource(
          alias,
          reading,
          'saved-source',
        );
        return data.isCurrentDatabase?.() === true &&
          (await exact(records, database, reading))
          ? document
          : unavailable;
      }),
    };
  };
}
