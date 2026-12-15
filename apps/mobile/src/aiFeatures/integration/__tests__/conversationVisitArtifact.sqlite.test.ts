import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  expectPreparedVisitDisplayParity,
  generatedVisitFixtureResult,
  createGeneratedVisitDisplay,
  secondGeneratedCandidate,
} from '../testSupport/expectPreparedVisitDisplayParity';
import { selectOverviewVisitDisplayReceipt } from '../../../routes/overview/overviewVisitDisplayReceipt';
import { prepareOwnedVisitQuestionFact } from '../prepareOwnedVisitQuestionFact';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import {
  appointment,
  candidate,
  citation,
  evidenceSpan,
  sourceRecord,
  input,
  repository,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { saveReviewedVisitQuestions } from '../../../agent/visitQuestions/persistence';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../testSupport/featureServiceFixtures';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import { restoreConversationVisitQuestions } from '../restoreConversationVisitQuestions';
import { prepareConversationVisitRetention } from '../prepareConversationVisitRetention';
import { createVisitQuestionSourceService } from '../visitQuestionSourceRegistration';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';

test('reopens a source-backed visit candidate from SQLite and refuses a changed appointment', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-visit-turn-'));
  const path = join(directory, 'records.sqlite');
  let connection = openSqliteTestDatabase(path);
  jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-10-07T04:00:00.000Z'));
  try {
    await prepareBorrowedDatabase(connection.database);
    let records = createRecordRepository(connection.database);
    await records.put('appointment', appointment);
    await records.put('source_record', sourceRecord as never);
    await records.put('evidence_span', evidenceSpan as never);
    let storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('session', await storage.currentGeneration());
    const registry = new LocalEvidenceReferenceRegistry();
    const data = {
      ...localData([]).data,
      repository: {
        readRecord: async (
          kind: Parameters<typeof records.get>[0],
          id: string,
        ) => records.get(kind, id),
        querySource: async () => ({
          status: 'available',
          complete: true,
          records: [
            {
              kind: 'source_record',
              record: (await records.get('source_record', sourceRecord.id))!,
            },
            {
              kind: 'evidence_span',
              record: (await records.get('evidence_span', evidenceSpan.id))!,
            },
          ],
        }),
      } as never,
    };
    const register = createVisitQuestionSourceService(
      registry,
      async () => data,
    ).registerVisitQuestionSource;
    const prepared = await prepareConversationVisitRetention({
      result: generatedVisitFixtureResult(),
      question: '진료 질문을 준비해 주세요',
      answer: '준비했어요',
      loadLocalData: async () => data,
      registry,
      registerSource: register,
    })(new AbortController().signal);
    await storage.append({
      id: 'turn',
      sessionId: 'session',
      createdAt: '2026-10-05T00:00:00.000Z',
      status: 'complete',
      ...prepared,
    });
    let appActive = true;
    let liveDisplayed = true;
    const displayed = createGeneratedVisitDisplay(() => appActive);
    const activeRead = jest.fn(
      (...args: Parameters<typeof storage.readSessionMany>) =>
        storage.readSessionMany(...args),
    );
    const readPrepared = (turnId: string, sessionVersion = 0) =>
      prepareOwnedVisitQuestionFact({
        owner: {
          sessionId: 'session',
          sessionVersion,
          turnId,
          mountedSession: 7,
          displayReceipt: () =>
            selectOverviewVisitDisplayReceipt({
              access: appActive,
              pending: false,
              live: liveDisplayed
                ? { mountedSession: 7, turnId: 'turn' }
                : undefined,
              savedPreviewVisible: true,
            }),
          appointment,
          orderQuestions: displayed.orderQuestions,
          current: () => appActive,
          protectedDataAvailable: async () => appActive,
        },
        storage: { readSessionMany: activeRead },
        data,
        loadAppointment: async () =>
          await records.get('appointment', appointment.id),
        loadSaved: (boundRegistry, appointmentId) =>
          loadSavedVisitQuestionState({
            appointmentId,
            records,
            sourceReader: data.repository,
            registry: boundRegistry,
          }),
        signal: new AbortController().signal,
      });
    appActive = false;
    expect(await readPrepared('turn')).toBeUndefined();
    expect(activeRead).not.toHaveBeenCalled();
    appActive = true;
    expect(await readPrepared('another-retained-turn')).toBeUndefined();
    expect(await readPrepared('turn', 1)).toBeUndefined();
    const retiredFact = await readPrepared('turn');
    liveDisplayed = false;
    activeRead.mockClear();
    expect(await retiredFact?.revalidate(new AbortController().signal)).toBe(
      false,
    );
    expect(await readPrepared('turn')).toBeUndefined();
    expect(activeRead).not.toHaveBeenCalled();
    liveDisplayed = true;
    expect(await retiredFact?.revalidate(new AbortController().signal)).toBe(
      false,
    );
    const beforeSavedEdit = await expectPreparedVisitDisplayParity(
      () => readPrepared('turn'),
      displayed.editFirstQuestion,
      candidate.questionText,
      secondGeneratedCandidate.questionText,
      displayed.reverse,
    );
    await saveReviewedVisitQuestions({
      ...input(repository()),
      repository: records,
      questions: [
        { ...candidate, questionText: '저장한 수정 질문을 확인할까요?' },
      ],
      expectedSavedQuestions: [],
    });
    // A local edit is not generated-artifact-only content. Do not fall back
    // to stale generated wording or transmit the user's saved replacement.
    expect(
      await beforeSavedEdit?.revalidate(new AbortController().signal),
    ).toBe(false);
    expect(await readPrepared('turn')).toBeUndefined();
    connection.close();
    connection = openSqliteTestDatabase(path);
    records = createRecordRepository(connection.database);
    storage = createConversationArtifactStorage(connection.database);
    const freshRegistry = new LocalEvidenceReferenceRegistry();
    const restored = await restoreConversationArtifact({
      id: 'turn',
      storage,
      registry: freshRegistry,
      data,
      signal: new AbortController().signal,
    });
    expect(restored?.visitQuestions?.candidates[0]?.identity?.id).toBe(
      candidate.identity?.id,
    );
    expect(
      restored?.visitQuestions?.candidates[0]?.citations[0]?.sourceId,
    ).not.toBe(citation.sourceId);
    const restoredReview = await restoreConversationVisitQuestions({
      appointmentId: appointment.id,
      ownerKey: 'session:turn',
      candidates: restored!.visitQuestions!.candidates,
      registry: freshRegistry,
      signal: new AbortController().signal,
      loadAppointment: async () =>
        await records.get('appointment', appointment.id),
      loadSaved: appointmentId =>
        loadSavedVisitQuestionState({
          appointmentId,
          records,
          sourceReader: data.repository,
          registry: freshRegistry,
        }),
    });
    expect(restoredReview?.review.items[0]?.question.identity?.id).toBe(
      candidate.identity?.id,
    );
    expect(restoredReview?.review.items).toHaveLength(2);
    expect(restoredReview?.review.items[0]).toMatchObject({
      selected: true,
      origin: 'saved',
      question: { questionText: '저장한 수정 질문을 확인할까요?' },
    });
    await records.put('appointment', {
      ...appointment,
      clinicLabel: 'changed',
    });
    expect(
      await restoreConversationArtifact({
        id: 'turn',
        storage,
        registry: freshRegistry,
        data,
        signal: new AbortController().signal,
      }),
    ).toBeNull();
  } finally {
    connection.close();
    rmSync(directory, { recursive: true, force: true });
    jest.restoreAllMocks();
  }
});
