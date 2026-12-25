import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/unlockedDevice';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createRecordRepository } from '@orot/storage';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { bindArchivedVisitBookmark } from '../archivedVisitBookmarkIdentity';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  possibilityOriginal,
  savedAnswer as answer,
} from '../testSupport/savedReportsOverOneRecord';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';

test.each(['deletion', 'provenance change'] as const)(
  'saved possibility and Visit reports after a value correction and then a %s',
  verifySavedReports,
);

async function verifySavedReports(
  invalidation: 'deletion' | 'provenance change',
) {
  const directory = mkdtempSync(join(tmpdir(), 'saved-report-record-'));
  const path = join(directory, 'reports.sqlite');
  const f = await setup(path);
  const corrected = {
    ...f.inside,
    value: { kind: 'quantity' as const, amount: 82, unit: 'bpm' },
  };
  try {
    await f.save('possibility', {
      answer,
      entryIntent: 'possibilities',
      sources: [f.personal],
      citations: [f.personal.reference],
      possibilityOriginal,
    });
    await f.repository.put('appointment', appointment);
    const appointmentRevision = fingerprint(
      await f.repository.get('appointment', appointment.id),
    );
    const appointmentSource = {
      ...f.personal.reference,
      sourceId: appointment.id,
      evidenceId: appointment.id,
      sourceRevision: appointmentRevision,
      evidenceRevision: appointmentRevision,
    };
    await f.save('visit', {
      sources: [
        f.personal,
        {
          reference: appointmentSource,
          records: [
            {
              kind: 'appointment',
              id: appointment.id,
              revision: appointmentRevision,
            },
          ],
        },
      ],
      citations: [f.personal.reference],
      visitQuestions: {
        appointmentId: appointment.id,
        source: appointmentSource,
        candidates: [
          {
            identity: { id: 'visit-question' },
            questionText: 'Original synthetic question',
            rationale: 'Original synthetic reason',
            priority: 'important',
            citations: [],
          },
        ],
      },
    });
    await f.repository.put('health_observation', {
      ...corrected,
      value: { ...corrected.value, amount: 81 },
    });
    await f.repository.put('health_observation', corrected);
  } finally {
    f.close();
  }
  const connection = createHealthEvidenceTestDatabase(path);
  try {
    const database = guardedNativeDatabase(connection.database);
    const repository = createRecordRepository(database);
    let allowed = true;
    let owner = true;
    const storage = createConversationArtifactStorage(database, () => owner);
    await storage.currentGeneration();
    const target = {
      sessionId: 'selected',
      sessionVersion: 0,
      turnId: 'possibility',
      createdAt: '2026-10-05T00:00:00.000Z',
    };
    const selection = {
      artifactId: target.turnId,
      createdAt: target.createdAt,
      lease: { id: target.sessionId, version: target.sessionVersion },
      current: () => true,
      confirmProtected: async () => allowed,
    };
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => allowed,
      subscribe: () => () => {},
      begin: async () => true,
      end: () => {},
      isActive: async () => true,
    });
    const archive = createArchivedCitationService(
      async () =>
        ({
          openConversationArtifactStorage: async () => storage,
          repository: { readRecord: repository.get },
          loadStaleArtifacts: async () => [],
        }) as unknown as AiFeatureLocalData,
    );
    const signal = new AbortController().signal;
    expect(await storage.readSavedPossibilityDetail(selection)).toMatchObject({
      savedArtifact: { answer },
    });
    expect(await storage.readPossibilityOriginal(selection)).toBeNull();
    const reopenData = jest.fn(async (): Promise<AiFeatureLocalData> => {
      throw new Error('Reopening must not initialize generation data.');
    });
    const reader = createGeneratedReportReader(
      database,
      { data: reopenData, records: jest.fn() },
      () => owner,
    );
    const row = (await reader.list()).find(entry => entry.id === target.turnId);
    if (!row) throw new Error('Missing report row');
    const detailController = new AbortController();
    try {
      const detail = await reader.read(row, detailController.signal, jest.fn());
      expect(
        detail?.conversationPossibility?.sections.map(
          section => section.content,
        ),
      ).toEqual(answer.split('\n'));
    } finally {
      detailController.abort();
    }
    const [visitRow] = await storage.readSessionPresentationMany(
      target.sessionId,
      target.sessionVersion,
      ['visit'],
    );
    if (visitRow?.status !== 'complete' || !visitRow.archivedVisitBookmark)
      throw new Error('Missing visit report');
    expect(
      await storage.readArchivedVisitBookmarkPreview({
        marker: bindArchivedVisitBookmark(
          visitRow.archivedVisitBookmark,
          target.sessionVersion,
        ),
        lease: selection.lease,
        current: () => allowed && owner,
      }),
    ).toMatchObject({
      questions: [{ questionText: 'Original synthetic question' }],
    });
    const citation = await archive.resolve(target, 0, signal);
    if (citation?.kind !== 'detail') throw new Error('Missing citation');
    const read = () => archive.read(citation.owner, citation.reference, signal);
    expect(await read()).toMatchObject({
      status: 'available',
      document: { records: [{ record: { value: corrected.value } }] },
    });
    const visitCitation = await archive.resolve(
      { ...target, turnId: 'visit' },
      0,
      signal,
    );
    if (visitCitation?.kind !== 'detail')
      throw new Error('Missing visit citation');
    expect(
      await archive.read(visitCitation.owner, visitCitation.reference, signal),
    ).toMatchObject({
      status: 'available',
      document: { records: [{ record: { value: corrected.value } }] },
    });
    allowed = false;
    // A pressed citation reads the real store; a native lock is not a gate.
    expect(await read()).toMatchObject({ status: 'available' });
    expect(await storage.readSavedPossibilityDetail(selection)).toBeNull();
    allowed = true;
    owner = false;
    expect(await read()).toEqual({ status: 'unavailable' });
    owner = true;
    if (invalidation === 'deletion') {
      await repository.delete('health_observation', corrected.id);
    } else {
      await repository.put('health_observation', {
        ...corrected,
        provenance: { ...corrected.provenance, origin: 'derived' },
      });
    }
    const preview = await storage.readArchivedVisitBookmarkPreview({
      marker: bindArchivedVisitBookmark(
        visitRow.archivedVisitBookmark,
        target.sessionVersion,
      ),
      lease: selection.lease,
      current: () => allowed && owner,
    });
    const detail = await storage.readSavedPossibilityDetail(selection);
    const links = [
      await read(),
      await archive.read(visitCitation.owner, visitCitation.reference, signal),
    ];
    if (invalidation === 'deletion') {
      // Only the deleted record's own link says that it is gone.
      expect(links).toEqual(Array(2).fill({ status: 'missing' }));
    } else {
      for (const link of links)
        expect(link).toMatchObject({
          status: 'available',
          document: {
            records: [{ record: { provenance: { origin: 'derived' } } }],
          },
        });
    }
    expect(detail).toMatchObject({ savedArtifact: { answer } });
    expect(preview).toMatchObject({
      questions: [{ questionText: 'Original synthetic question' }],
    });
    expect(reopenData).not.toHaveBeenCalled();
  } finally {
    connection.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
