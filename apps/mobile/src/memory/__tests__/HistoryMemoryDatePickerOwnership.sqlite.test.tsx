import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { HistoryMemoryDetail } from '../HistoryMemoryDetail';
import { openLocalManualHistoryRepository } from '../../manualHistory/localRepository';
import { mockManualHistoryScreenOwner } from '../testSupport/manualHistoryScreenOwner';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
}));

const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const originalDate = '2024-02-09';
const staleDate = '2024-02-10';
const newDate = '2024-02-11';
const dateButton = 'manual-history-open-date-picker';
const unknown = 'manual-history-date-unknown';
const unknownSelected = 'manual-history-date-unknown-selected';

function picker() {
  return screen.getByTestId('date-selection-sheet-anchor', {
    includeHiddenElements: true,
  });
}

function deliverDate(date: string) {
  return fireEvent(picker(), 'result', { nativeEvent: { date } });
}

test.each([
  { label: 'date explicitly unknown', selectAgain: false },
  { label: 'a date explicitly selected in a new sheet', selectAgain: true },
])(
  'preserves $label after a stale sheet result and SQLite reopen',
  async ({ selectAgain }) => {
    const directory = mkdtempSync(
      join(tmpdir(), 'manual-history-sheet-owner-'),
    );
    const file = join(directory, 'memory.sqlite');
    const sqlite = createHealthEvidenceTestDatabase(file);
    const correctedTitle = 'Synthetic corrected entry';
    let correctedId: string | undefined;
    try {
      await runMigrations(sqlite.database);
      const repository = createRecordRepository(sqlite.database);
      mockManualHistoryScreenOwner(sqlite.database, repository);
      const { manualHistory } = repository;
      const original = await manualHistory.create({
        kind: 'note',
        title: 'Synthetic dated entry',
        details: 'Synthetic details.',
        effectiveDate: { status: 'known', date: originalDate },
      });
      const changed = jest.fn();
      const view = await render(
        <HistoryMemoryDetail
          record={original}
          onChanged={changed}
          onDeleted={jest.fn()}
          openRepository={openLocalManualHistoryRepository}
        />,
      );
      try {
        await fireEvent.press(
          await screen.findByTestId('manual-history-correct'),
        );
        await fireEvent.press(screen.getByTestId(dateButton));
        expect(picker().props.request).toMatchObject({
          id: 1,
          date: originalDate,
        });
        await fireEvent.press(screen.getByTestId(unknown));
        expect(screen.getByTestId(unknownSelected)).toBeVisible();
        if (selectAgain) await fireEvent.press(screen.getByTestId(unknown));

        await deliverDate(staleDate);
        if (selectAgain) {
          expect(screen.getByTestId(dateButton)).not.toHaveTextContent(
            staleDate,
          );
          await fireEvent.press(screen.getByTestId(dateButton));
          expect(picker().props.request).toMatchObject({ id: 2, date: '' });
          await deliverDate(newDate);
          expect(screen.getByTestId(dateButton)).toHaveTextContent(newDate);
        } else {
          expect(screen.getByTestId(unknownSelected)).toBeVisible();
        }
        await fireEvent.changeText(
          screen.getByTestId('manual-history-title-input'),
          correctedTitle,
        );
        await fireEvent.press(screen.getByTestId('manual-history-save'));
        await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
        correctedId = changed.mock.calls[0]?.[0]?.slice(
          'manual-history:'.length,
        );
      } finally {
        await view.unmount();
      }
    } finally {
      sqlite.close();
      if (!correctedId) rmSync(directory, { recursive: true, force: true });
    }

    const reopened = createHealthEvidenceTestDatabase(file);
    try {
      const { manualHistory } = createRecordRepository(reopened.database);
      const current = await manualHistory.list();
      expect(current).toHaveLength(1);
      const [corrected] = current;
      expect(corrected).toMatchObject({
        id: correctedId,
        title: correctedTitle,
        effectiveDate: selectAgain
          ? { status: 'known', date: newDate }
          : { status: 'unknown' },
        provenance: { origin: 'user_reported' },
        reviewState: { status: 'unreviewed' },
      });
      expect(await manualHistory.history(corrected!.id)).toEqual([
        expect.objectContaining({
          id: corrected!.supersedesId,
          effectiveDate: { status: 'known', date: originalDate },
        }),
        corrected,
      ]);
    } finally {
      reopened.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
