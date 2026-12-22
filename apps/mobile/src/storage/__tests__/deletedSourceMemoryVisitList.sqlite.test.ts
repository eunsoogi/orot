import '../../../test-support/mocks/conversationExecution';
import {
  appointment,
  now,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { question } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createManualVisitRecords } from '../../ragConversation/manualVisitRecordService';
import {
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
} from '@orot/storage';
import { memoryMadeFromRecord } from '../testSupport/memoryMadeFromRecord';
import { saveResearch } from '../testSupport/savedResearchOverOneRecord';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const parents = {
  'an AI summary that cites the memory': [
    'generated_summary',
    'health-summary',
    'symptom_summary',
  ],
  'an AI answer that cites the memory': [
    'generated_conversation',
    'typed',
    'conversation_turn',
  ],
  'research that cites the recording': [
    'generated_research',
    'research-1',
    'research_web_explanation',
  ],
} as const;

// A question stores a cited memory as the records that the memory was made from.
test.each([
  'a memory of the recording',
  'a memory of an extracted record',
  'an AI summary that cites the memory',
  'an AI answer that cites the memory',
  'research that cites the recording',
] as const)(
  'a reviewed list over %s stays for display only after the recording and its memory are deleted',
  cited =>
    withSavedReports(
      async f => {
        const made = await memoryMadeFromRecord(
          f.db,
          f.repository,
          'source_record',
        );
        await f.repository.put('encounter', {
          id: 'extracted-encounter',
          effectiveAt: now,
          recordedAt: now,
          ingestedAt: now,
          provenance: { origin: 'derived', sourceRecordIds: [made.recordId] },
          reviewState: { status: 'unreviewed' },
          encounterKind: 'outpatient',
          summary: 'Synthetic extracted visit',
        });
        const { research } = await saveResearch(f);
        await f.db.execute(
          "INSERT INTO research_artifact_sources VALUES (1, 'source_record', ?)",
          [made.recordId],
        );
        const revisions = {
          generated_research: fingerprint(await research.read(1)),
          generated_summary: fingerprint(
            await f.summaryStorage.read('health-summary'),
          ),
          generated_conversation: fingerprint(await f.storage.read('typed')),
        };
        // The AI parents cite the memory beside their own record, which stays.
        await f.db.execute(
          "INSERT INTO symptom_summary_sources VALUES ('health-summary', 'reviewed_memory', ?)",
          [made.memoryId],
        );
        await f.db.execute(
          "INSERT INTO conversation_artifact_sources VALUES ('typed', 'reviewed_memory', ?)",
          [made.memoryId],
        );
        const parent = Object.entries(parents).find(([name]) => name === cited);
        const [kind, id, type] = parent?.[1] ?? [];
        await f.repository.put('visit_question', {
          ...question('listed', appointment.id, 1, []),
          provenance: {
            origin: 'derived',
            sourceRecordIds: [
              appointment.id,
              ...(cited === 'a memory of the recording'
                ? [made.recordId]
                : parent
                  ? []
                  : ['extracted-encounter']),
            ],
          },
          ...(kind && {
            generatedArtifactSources: [
              { kind, id, revision: revisions[kind], type },
            ],
          }),
        } as Parameters<typeof f.repository.put<'visit_question'>>[1]);
        await createVisitQuestionRecordRepository(f.db, {
          clock: () => now,
        }).saveManual({
          appointmentId: appointment.id,
          questionId: 'listed',
          expectedQuestionRevision: (await readVisitQuestionRevision(
            f.db,
            'listed',
          ))!,
          answer: 'Synthetic answer',
        });
        const evidence = createLocalHealthEvidenceRepository(f.db);
        expect(
          (await evidence.readInventory()).records.map(row => row.record.id),
        ).toContain('listed');
        expect(await made.removeRecording()).toMatchObject({
          sourceDeleted: true,
          memoriesDeleted: 1,
        });
      },
      async opened => {
        const sourceReader = createLocalHealthEvidenceRepository(
          opened.database,
        );
        const load = (currentEvidenceOnly?: true) =>
          loadSavedVisitQuestionState({
            appointmentId: appointment.id,
            records: opened.repository,
            sourceReader,
            registry: new LocalEvidenceReferenceRegistry(),
            ...(currentEvidenceOnly && { currentEvidenceOnly }),
          });
        expect(await load()).toMatchObject({
          status: 'ready',
          questions: [{ questionText: '질문 listed' }],
        });
        const service = createManualVisitRecords(opened.database);
        const [first] = await service.load(appointment.id);
        expect(first?.records).toMatchObject([{ answer: 'Synthetic answer' }]);
        expect(await load(true)).toMatchObject({ status: 'error' });
        const { records } = await sourceReader.readInventory();
        expect(
          records.filter(row => row.kind.startsWith('visit_question')),
        ).toEqual([]);
        await service.edit({
          id: first!.records[0]!.id,
          expectedRevision: 1,
          answer: 'Edited synthetic answer',
        });
        expect((await service.load(appointment.id))[0]?.records).toMatchObject([
          { answer: 'Edited synthetic answer', revision: 2 },
        ]);
      },
    ),
);
