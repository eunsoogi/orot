import {
  cleanup,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import {
  bindCatalogRowOwner,
  bindSelectedRecentSummary,
} from '../catalogRowOwner';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { generatedReportCopy } from '../text';
import type { GeneratedReportRow } from '../types';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);
jest.mock('../readers', () => ({
  ...jest.requireActual('../readers'),
  openGeneratedReportReader: jest.fn(),
}));

test.each(['settled', 'legacy', 'quarantined'] as const)(
  'mounted Recent Visit detail does not rewrite the selected period policy: %s',
  async mode => {
    const f = await visitHealthFixture();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await f.save();
      if (mode === 'legacy')
        await f.database.execute('DELETE FROM visit_period_policy');
      if (mode === 'quarantined')
        await f.database.execute(
          "UPDATE visit_period_policy SET status='quarantined'",
        );
      const readPolicies = async () =>
        (await f.database.execute('SELECT * FROM visit_period_policy')).rows;
      const prior = await readPolicies();
      expect(prior).toHaveLength(mode === 'legacy' ? 0 : 1);
      const data = {
        repository: createLocalHealthEvidenceRepository(f.database),
        readHealthContext: f.read,
        isCurrentDatabase: () => true,
      } as AiFeatureLocalData;
      const owns = (db: SqlDatabase) => db === f.database;
      jest.mocked(currentCanonicalEvidenceOwner).mockReturnValue(f.database);
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(records => records === f.records);
      const reader = createGeneratedReportReader(
        f.database,
        { data: async () => data, records: async () => f.records },
        owns,
      );
      jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
      const appointment = f.prepared.appointment.id;
      const row: GeneratedReportRow = {
        origin: 'visit',
        kind: 'visit_questions',
        key: 'visit:' + appointment,
        id: appointment,
        createdAt: '2026-10-05T00:00:00Z',
        unavailable: false,
      };
      bindCatalogRowOwner(row, () => true);
      bindSelectedRecentSummary(row, {
        database: f.database,
        async verify(current) {
          return (
            current() &&
            JSON.stringify(await readPolicies()) === JSON.stringify(prior)
          );
        },
      });
      await render(<GeneratedReportDetailDestination row={row} active />);
      await waitFor(() => {
        expect(
          screen.getByText(
            mode === 'quarantined'
              ? generatedReportCopy.unavailable
              : f.question.questionText,
          ),
        ).toBeVisible();
      });
      expect(await readPolicies()).toEqual(prior);
    } finally {
      await cleanup();
      AppState.currentState = phase;
      f.close();
      jest.mocked(currentCanonicalEvidenceOwner).mockReset();
      jest.mocked(isCurrentLocalRecordRepository).mockReset();
      jest.mocked(openGeneratedReportReader).mockReset();
    }
  },
);
