import { render, screen } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { restoreSavedVisitQuestions } from '../../aiFeatures/integration/savedVisitQuestions';
import { saveReviewedVisitQuestions } from '../../agent/visitQuestions/persistence';
import {
  appointment,
  evidenceSpan,
  input,
  repository,
  sourceRecord,
} from '../../agent/visitQuestions/testing/persistenceFixtures';
import { openLocalStorage } from '../../storage/secureDatabase';
import { VisitPreparationEditor } from '../VisitPreparationEditor';

const { createHash } = require('node:crypto') as {
  createHash(algorithm: string): {
    update(text: string): { digest(encoding: string): string };
  };
};

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  isCurrentLocalRecordRepository: () => true,
}));
jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: () => async () => true,
}));

test('shows saved questions and the restoration notice after the original source changes', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  const priorState = AppState.currentState;
  const priorFingerprint = NativeModules.OrotConsentFingerprint;
  AppState.currentState = 'active';
  NativeModules.OrotConsentFingerprint = {
    sha256: async (text: string) =>
      createHash('sha256').update(text).digest('hex'),
  };
  try {
    await runMigrations(connection.database);
    const records = createRecordRepository(connection.database);
    jest.mocked(openLocalStorage).mockResolvedValue(records);
    await records.put('appointment', appointment);
    await records.put('source_record', sourceRecord as never);
    await records.put('evidence_span', evidenceSpan as never);
    const persisted = await saveReviewedVisitQuestions({
      ...input(repository()),
      repository: records,
      generationCaveats: ['incomplete_coverage'],
    });
    await records.put('source_record', {
      ...sourceRecord,
      recordedAt: '2026-10-02T00:00:00Z',
      ingestedAt: '2026-10-02T00:00:00Z',
    } as never);
    const saved = await restoreSavedVisitQuestions({
      appointmentId: appointment.id,
      records,
      sourceReader: {
        querySource: async () => ({
          status: 'available',
          complete: true,
          records: [],
        }),
      } as never,
      registry: new LocalEvidenceReferenceRegistry(),
    });
    await render(
      <VisitPreparationEditor appointment={appointment} saved={saved} />,
    );
    expect(
      await screen.findByText('버전이 바뀌었습니다', { exact: false }),
    ).toBeTruthy();
    expect(screen.getByText(persisted.questions[0]!.questionText)).toBeTruthy();
  } finally {
    AppState.currentState = priorState;
    NativeModules.OrotConsentFingerprint = priorFingerprint;
    connection.close();
  }
});
