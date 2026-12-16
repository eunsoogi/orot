import type { SqlDatabase } from '@orot/storage';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { readSavedVisitPeriodDisplay } from './readSavedVisitPeriodDisplay';
import { readConversationEvidenceSource } from '../agent/visitQuestions/conversationSources';
import { parseConversationLocator } from '../agent/visitQuestions/conversationEvidence';
import { localEvidenceFingerprint } from '../agent/visitQuestions/evidence';
import { savedSpanId } from '../agent/visitQuestions/savedSpanReference';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../aiFeatures/integration/savedVisitQuestions';
import { deferSavedVisitSourceData } from './deferSavedVisitSourceData';
import type { SavedVisitSourceTarget } from './types';

const unavailable = { status: 'unavailable' } as const;

/** Reselect the exact saved question under the viewer's lease, without inheriting
 * a covered parent route's read access or a live provider's evidence registry. */
export function createSavedVisitSource(
  database: SqlDatabase,
  dependencies: {
    data: typeof import('../aiFeatures/integration/localData').openAiFeatureLocalData;
    records: typeof import('../storage/secureDatabase').openLocalStorage;
  },
  owns?: (database: SqlDatabase) => boolean,
) {
  return async (
    target: SavedVisitSourceTarget,
    signal: AbortSignal,
    selected: () => boolean,
  ) => {
    const current = () =>
      !signal.aborted && selected() && owns?.(database) === true;
    if (!current()) return;
    const records = await dependencies.records();
    if (!current()) return;
    const sourceData = deferSavedVisitSourceData({
      database,
      records,
      current,
      open: dependencies.data,
    });
    if (!sourceData.current(signal)) return;
    const registry = new LocalEvidenceReferenceRegistry();
    const saved = await loadSavedVisitQuestionState({
      appointmentId: target.turnId,
      records,
      registry,
      sourceData,
    });
    const exact = target.visitQuestion;
    if (!sourceData.current(signal) || saved.status !== 'ready') return;
    const question = saved.questions.find(
      entry =>
        entry.identity.id === exact.id &&
        entry.identity.expectedRevision === exact.revision,
    );
    const reference = question?.citations.find(citation => {
      const original = saved.resolveCitation?.(citation);
      if ('spanId' in exact) return savedSpanId(original) === exact.spanId;
      if ('savedPeriod' in exact)
        return (
          original?.sourceId === exact.savedPeriod.id &&
          original.sourceRevision === exact.savedPeriod.revision &&
          Boolean(parseHealthContextScope(original.locator))
        );
      const source = original && parseConversationLocator(original.locator);
      return (
        source?.kind === exact.savedConversation.kind &&
        source.id === exact.savedConversation.id &&
        source.revision === exact.savedConversation.revision
      );
    });
    if (!reference) return;
    const original = saved.resolveCitation?.(reference);
    const conversation = original && parseConversationLocator(original.locator);
    const period =
      'savedPeriod' in exact && parseHealthContextScope(original?.locator);
    if (!('spanId' in exact) && !conversation && !period) return;
    const verifyQuestion = async (reading: AbortSignal) => {
      if (!sourceData.current(reading)) return false;
      const row = await records.get('visit_question', exact.id);
      return Boolean(
        row &&
        sourceData.current(reading) &&
        localEvidenceFingerprint(row) === exact.revision,
      );
    };
    return {
      reference,
      ownerCurrent: () => sourceData.current(signal),
      async read(reading: AbortSignal) {
        if (!(await verifyQuestion(reading))) return unavailable;
        const document = conversation
          ? await readConversationEvidenceSource(conversation, reading, {
              database,
              current: () => sourceData.current(reading),
            })
          : period
            ? await readSavedVisitPeriodDisplay({
                database,
                records,
                question: exact,
                scope: period,
                current: () => sourceData.current(reading),
                signal: reading,
              })
            : await registry.readSource(reference, reading);
        return (await verifyQuestion(reading)) ? document : unavailable;
      },
    };
  };
}
