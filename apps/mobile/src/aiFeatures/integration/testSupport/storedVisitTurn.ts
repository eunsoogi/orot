import type { SqlDatabase } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import {
  appointment,
  evidenceSpan,
  sourceRecord,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { prepareConversationVisitRetention } from '../prepareConversationVisitRetention';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import { restoreConversationVisitQuestions } from '../restoreConversationVisitQuestions';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { createVisitQuestionSourceService } from '../visitQuestionSourceRegistration';
import { localData } from './featureServiceFixtures';

declare const require: (specifier: string) => unknown;
const { createHash } = require('node:crypto') as {
  createHash(algorithm: string): {
    update(text: string): { digest(encoding: 'hex'): string };
  };
};
export const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

const signal = new AbortController().signal;

/** The synthetic visit and its cited note, stored once per database. */
export async function putVisitRecords(database: SqlDatabase) {
  const records = createRecordRepository(database);
  await records.put('appointment', appointment);
  await records.put('source_record', sourceRecord as never);
  await records.put('evidence_span', evidenceSpan as never);
  const storage = createConversationArtifactStorage(database);
  await storage.createSession('session', await storage.currentGeneration());
}

/** One launch of the app over a stored database: a registry of its own, the
 * production write of a visit turn and the production restore of its card. */
export function visitTurnLaunch(database: SqlDatabase) {
  const records = createRecordRepository(database);
  const storage = createConversationArtifactStorage(database);
  const registry = new LocalEvidenceReferenceRegistry();
  const repository = {
    readRecord: async (kind: Parameters<typeof records.get>[0], id: string) =>
      records.get(kind, id),
    querySource: async () => ({
      status: 'available',
      complete: true,
      records: [
        {
          kind: 'source_record',
          record: await records.get('source_record', sourceRecord.id),
        },
        {
          kind: 'evidence_span',
          record: await records.get('evidence_span', evidenceSpan.id),
        },
      ],
    }),
  } as unknown as AiFeatureLocalData['repository'];
  const data = { ...localData([]).data, repository };
  const rows = () =>
    database
      .execute('SELECT id, result_json FROM conversation_artifacts ORDER BY id')
      .then(result => result.rows);
  return {
    database,
    records,
    storage,
    registry,
    data,
    rows,
    async write(
      result: Parameters<typeof prepareConversationVisitRetention>[0]['result'],
      answer: string,
    ) {
      const prepared = await prepareConversationVisitRetention({
        result,
        question: '진료 질문을 준비해 주세요',
        answer,
        loadLocalData: async () => data,
        registry,
        registerSource: createVisitQuestionSourceService(
          registry,
          async () => data,
        ).registerVisitQuestionSource,
      })(signal);
      await storage.append({
        id: 'turn',
        sessionId: 'session',
        createdAt: '2026-10-05T00:00:00.000Z',
        status: 'complete',
        ...prepared,
      });
      return (await rows())[0]!.result_json as string;
    },
    /** The state of a card with a save action, prepared from the stored turn. */
    async restore() {
      const turn = await restoreConversationArtifact({
        id: 'turn',
        storage,
        registry,
        data,
        signal,
      });
      if (!turn?.visitQuestions) return null;
      return restoreConversationVisitQuestions({
        ...turn.visitQuestions,
        ownerKey: 'session:turn',
        registry,
        signal,
        loadAppointment: async () =>
          await records.get('appointment', appointment.id),
        loadSaved: appointmentId =>
          loadSavedVisitQuestionState({
            appointmentId,
            records,
            sourceReader: repository,
            registry,
          }),
      });
    },
  };
}
