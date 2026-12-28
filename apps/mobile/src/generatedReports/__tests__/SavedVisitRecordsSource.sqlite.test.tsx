import '../../../test-support/mocks/unlockedDevice';
import '../testSupport/mockReportReader';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  createRecordRepository,
  runMigrations,
  updateMeal,
} from '@orot/storage';
import { seedEditedVisitRecordsSource } from '../testSupport/editedVisitRecordsSourceFixture';
import { formatDateTime } from '../../i18n';
import { formatMealTimestamp, slotLabel } from '../../diet/dietFormat';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  appointment,
  evidenceSpan,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportDetailDestinationProps,
} from '../types';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);

const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: true; force: true }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };

function mountSource(selection: GeneratedReportCitationSelection) {
  return render(
    <GeneratedReportSourceDestination
      active
      selection={selection}
      routeKey="visit-source"
      onBack={jest.fn()}
    />,
  );
}

function mountDetail(
  row: GeneratedReportDetailDestinationProps['row'],
  openReportSource: GeneratedReportDetailDestinationProps['openReportSource'],
) {
  return render(
    <GeneratedReportDetailDestination
      active
      row={row}
      openReportSource={openReportSource}
    />,
  );
}

test.each(['span', 'meal'] as const)(
  'opens the edited exact saved Visit %s only on tap; refuses replaced question and owner',
  async kind => {
    const scratch = mkdtempSync(join(tmpdir(), 'orot-synthetic-cold-visit-'));
    const file = join(scratch, 'scratch.sqlite');
    let connection = openSqliteTestDatabase(file);
    let database = connection.database;
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await runMigrations(database);
      let records = createRecordRepository(database);
      let owned = true;
      jest
        .mocked(currentCanonicalEvidenceOwner)
        .mockImplementation(() => (owned ? database : undefined));
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(candidate => owned && candidate === records);
      const { question, storedMeal, updatedText, meal } =
        await seedEditedVisitRecordsSource(database, records, kind);
      // Reopen the same physical sterile database. The canonical owner port below
      // must refer to the new connection, never to the retired predecessor.
      connection.close();
      connection = openSqliteTestDatabase(file);
      database = connection.database;
      records = createRecordRepository(database);
      const sourceReader = createLocalHealthEvidenceRepository(database);
      const query = jest.spyOn(sourceReader, 'querySource');
      const data = {
        ...localData([]).data,
        repository: sourceReader,
        isCurrentDatabase: () => owned,
      };
      const openData = jest.fn(async () => data);
      const reader = createGeneratedReportReader(
        database,
        { data: openData, records: async () => records },
        candidate => owned && candidate === database,
      );
      jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
      const row = (await reader.list()).find(
        item => item.kind === 'visit_questions',
      )!;
      const taps = jest.fn(
        (_selection: GeneratedReportCitationSelection) => true,
      );
      const detail = await mountDetail(row, taps);
      expect(await screen.findByText(question.questionText)).toBeVisible();
      expect(
        screen.getByText(
          `기록 시각: ${formatDateTime(new Date(question.recordedAt))}`,
        ),
      ).toBeVisible();
      expect(openData).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
      const pill = screen.getByTestId('next-visit-source-0-0');
      await fireEvent.press(pill);
      const selection = taps.mock.calls[0]?.[0];
      expect(selection?.target).toMatchObject({
        turnId: appointment.id,
        visitQuestion: {
          id: question.id,
          ...(kind === 'span'
            ? { spanId: evidenceSpan.id }
            : {
                savedConversation: {
                  kind: storedMeal.kind,
                  id: storedMeal.id,
                  revision: storedMeal.revision,
                },
              }),
        },
      });
      expect(openData).not.toHaveBeenCalled();
      if (!selection) throw new Error('No exact source selected');
      await detail.unmount();
      // A later question does not change the original selected source's identity.
      await records.put('visit_question', {
        ...question,
        id: 'later-sibling',
        questionText: '다른 합성 질문',
        position: 2,
        recordedAt: '2026-10-11T00:00:00Z',
        ingestedAt: '2026-10-11T00:00:00Z',
      });
      // Copying a selector does not transfer the in-memory route receipt.
      const priorOpens = jest.mocked(openGeneratedReportReader).mock.calls
        .length;
      const unowned = await mountSource({ ...selection });
      expect(
        await screen.findByTestId('generated-report-source-unavailable'),
      ).toBeVisible();
      expect(jest.mocked(openGeneratedReportReader)).toHaveBeenCalledTimes(
        priorOpens,
      );
      expect(openData).not.toHaveBeenCalled();
      await unowned.unmount();
      const source = await mountSource(selection);
      await screen.findByTestId('ai-feature-source-detail');
      if (kind === 'span')
        await fireEvent.press(
          await screen.findByTestId('ai-feature-source-section-1'),
        );
      expect(await screen.findByText(updatedText)).toBeVisible();
      expect(screen.queryByText(question.questionText)).toBeNull();
      if (kind === 'meal') {
        const movedTime = formatMealTimestamp(
          '2035-03-10T11:00:00.000Z',
          meal.utcOffsetMinutes,
        );
        expect(screen.queryByText('다른 합성 식사')).toBeNull();
        expect(screen.getByText(movedTime)).toBeVisible();
        expect(openData).not.toHaveBeenCalled();
      } else expect(query).toHaveBeenCalledTimes(1);
      await source.unmount();
      if (kind === 'meal') {
        // An explicit reopen follows the same visible record after its last menu is removed.
        const occurredAt = '2035-03-10T11:00:00.000Z';
        await updateMeal(database, { ...meal, occurredAt, menuItems: [] });
        const empty = await mountSource(selection);
        expect(
          await screen.findByText(
            formatMealTimestamp(occurredAt, meal.utcOffsetMinutes),
          ),
        ).toBeVisible();
        expect(screen.getByText(slotLabel(meal.slot))).toBeVisible();
        expect(screen.queryByText(updatedText)).toBeNull();
        expect(openData).not.toHaveBeenCalled();
        await empty.unmount();
      }
      const priorReads = query.mock.calls.length;
      // A delete/reinsert with identical prose is a new immutable question.
      await records.delete('visit_question', question.id);
      await records.put('visit_question', question);
      const priorData = openData.mock.calls.length;
      const stale = await mountSource(selection);
      expect(
        await screen.findByTestId('generated-report-source-unavailable'),
      ).toBeVisible();
      expect(query).toHaveBeenCalledTimes(priorReads);
      expect(openData).toHaveBeenCalledTimes(priorData);
      await stale.unmount();
      const currentRow = (await reader.list()).find(
        item => item.kind === 'visit_questions',
      )!;
      taps.mockClear();
      const currentDetail = await mountDetail(currentRow, taps);
      await fireEvent.press(await screen.findByTestId('next-visit-source-0-0'));
      const nextSelection = taps.mock.calls[0]?.[0];
      if (!nextSelection)
        throw new Error('No source for the current saved revision');
      await currentDetail.unmount();
      owned = false;
      const retired = await mountSource(nextSelection);
      expect(
        await screen.findByTestId('generated-report-source-unavailable'),
      ).toBeVisible();
      expect(query).toHaveBeenCalledTimes(priorReads);
      expect(openData).toHaveBeenCalledTimes(priorData);
      await retired.unmount();
    } finally {
      jest.mocked(currentCanonicalEvidenceOwner).mockReset();
      jest.mocked(isCurrentLocalRecordRepository).mockReset();
      AppState.currentState = phase;
      connection.close();
      rmSync(scratch, { recursive: true, force: true });
    }
  },
);
