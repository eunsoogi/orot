import {
  appointment,
  now,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { question } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createManualVisitRecords } from '../../ragConversation/manualVisitRecordService';
import type { VisitQuestion } from '@orot/domain';
import {
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
} from '@orot/storage';
import type { withSavedReports } from './savedReportsOverOneRecord';

type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];
type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];

/** A reviewed Visit Questions list with one saved visit answer. It rests on
 * `records` and on the earlier AI results in `generated`. */
export async function saveReviewedList(
  f: Fixture,
  records: readonly string[],
  generated: VisitQuestion['generatedArtifactSources'],
) {
  await f.repository.put('visit_question', {
    ...question('listed', appointment.id, 1, []),
    provenance: {
      origin: 'derived',
      sourceRecordIds: [appointment.id, ...records],
    },
    ...(generated && { generatedArtifactSources: generated }),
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
}

/** The list and its answer open as saved and serve nothing new. The person can
 * still edit the answer. */
export async function expectReviewedListKept(opened: Opened) {
  const sourceReader = createLocalHealthEvidenceRepository(opened.database);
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
  expect(records.filter(row => row.kind.startsWith('visit_question'))).toEqual(
    [],
  );
  await service.edit({
    id: first!.records[0]!.id,
    expectedRevision: 1,
    answer: 'Edited synthetic answer',
  });
  expect((await service.load(appointment.id))[0]?.records).toMatchObject([
    { answer: 'Edited synthetic answer', revision: 2 },
  ]);
}
