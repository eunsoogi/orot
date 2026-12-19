import { createRecordRepository } from '@orot/storage';
import { AppState } from 'react-native';
import { prepareReportDatabase } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import * as nativeOwner from '../../ragConversation/conversationExecutionNativeModule';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import {
  bindCatalogRowOwner,
  bindSelectedRecentSummary,
  carryCatalogRowOwner,
} from '../catalogRowOwner';
import { createGeneratedReportReader } from '../readers';
import { tapCatalogRow } from '../retainedReportTap';
import { seedSavedVisitRecordsPeriod } from '../testSupport/savedVisitRecordsPeriodFixture';
import type { GeneratedReportRow } from '../types';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);

const generation = '00000000-0000-4000-8000-000000000001';
const moved = '00000000-0000-4000-8000-000000000002';
type Case =
  | 'renewed'
  | 'recent'
  | 'before push changed'
  | 'after push locked'
  | 'version changed'
  | 'owner retired';

test.each<Case>([
  'renewed',
  'recent',
  'before push changed',
  'after push locked',
  'version changed',
  'owner retired',
])(
  'protected Visit period respects the selected catalog surface: %s',
  async mode => {
    const connection = openFinalSaveSqlite(true);
    const { database } = connection;
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    let protectedGeneration: string | null = generation;
    const sample = jest.fn(async () => protectedGeneration);
    if (mode === 'before push changed')
      sample.mockResolvedValueOnce(generation).mockResolvedValueOnce(moved);
    const witness = jest
      .spyOn(nativeOwner, 'optionalConversationExecutionModule')
      .mockReturnValue({
        encounterProtectedDataGeneration: sample,
      } as NonNullable<
        ReturnType<typeof nativeOwner.optionalConversationExecutionModule>
      >);
    try {
      await prepareReportDatabase(database);
      await ensureHealthContextGeneration(database);
      const records = createRecordRepository(database);
      let owned = true;
      jest
        .mocked(currentCanonicalEvidenceOwner)
        .mockImplementation(() => (owned ? database : undefined));
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(repo => owned && repo === records);
      const rawPeriod = jest.fn(async () => {
        throw Error('The body must not open the source period.');
      });
      const data = {
        repository: createLocalHealthEvidenceRepository(database),
        isCurrentDatabase: () => owned,
        readHealthContext: rawPeriod,
      } as AiFeatureLocalData;
      const reader = createGeneratedReportReader(
        database,
        {
          records: async () => records,
          data: async () => data,
        },
        db => owned && db === database,
      );
      const { question, scope } = await seedSavedVisitRecordsPeriod(
        database,
        records,
        'settled',
      );
      const row = (await reader.list()).find(
        item => item.kind === 'visit_questions',
      );
      if (!row) throw Error('Missing real Visit listing');
      const push = jest.fn<void, [GeneratedReportRow]>();
      if (mode === 'version changed')
        await records.put('visit_question', {
          ...question,
          rationale: 'Edited after original listing',
        });
      let selected: GeneratedReportRow | undefined;
      if (mode === 'recent') {
        selected = { ...row };
        bindCatalogRowOwner(selected, () => owned);
        bindSelectedRecentSummary(selected, {
          database,
          verify: async current => owned && current(),
        });
      } else {
        await tapCatalogRow(
          row,
          async () => reader,
          () => true,
          push,
          () => {},
          () => false,
        );
        selected = push.mock.calls[0]?.[0];
      }
      if (mode === 'before push changed' || mode === 'version changed') {
        expect(push).not.toHaveBeenCalled();
        expect(rawPeriod).not.toHaveBeenCalled();
        return;
      }
      if (!selected) throw Error('Missing protected navigation');
      if (mode === 'after push locked') protectedGeneration = null;
      if (mode === 'owner retired') owned = false;
      const route = carryCatalogRowOwner(selected, { ...selected });
      const signal = new AbortController().signal;
      const detail = await reader.read(
        route,
        signal,
        undefined,
        undefined,
        true,
      );
      expect(rawPeriod).not.toHaveBeenCalled();
      if (!owned || protectedGeneration === null) {
        expect(detail).toBeNull();
        return;
      }
      expect(detail?.visitQuestions?.[0]?.questionText).toBe(
        question.questionText,
      );
      if (mode === 'recent') {
        expect(detail?.visitQuestions?.[0]?.sourceLinks).toBeUndefined();
        return;
      }
      const exact = detail?.visitQuestions?.[0]?.sourceLinks?.[0];
      if (!exact || !('savedPeriod' in exact.visitQuestion))
        throw Error('Renewed full Records must not be misidentified as Recent');
      const source = await reader.savedVisitSource?.(exact, signal, () => true);
      expect(await source?.read(signal)).toMatchObject({
        status: 'available',
        document: { sourceKind: 'health_context_period', scope },
      });
      expect(rawPeriod).not.toHaveBeenCalled();
    } finally {
      witness.mockRestore();
      AppState.currentState = phase;
      jest.mocked(currentCanonicalEvidenceOwner).mockReset();
      jest.mocked(isCurrentLocalRecordRepository).mockReset();
      connection.close();
    }
  },
);
