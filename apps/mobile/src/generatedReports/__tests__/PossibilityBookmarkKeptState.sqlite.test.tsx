import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { holdMockHealthSummaryProtection } from '../testSupport/standaloneHealthSummaryFixture';
import {
  action,
  narrative,
  kept,
  mountOriginal,
  setForegroundFixture,
  fixture,
} from '../testSupport/standalonePossibilityBookmarkFixture';

beforeEach(() => {
  holdMockHealthSummaryProtection();
});
test.each(['inline', 'pushed'] as const)(
  'a new committed bookmark is one disabled kept action and announces once: %s',
  async mode => {
    const { f, reader } = await fixture(':memory:', true);
    const restore = setForegroundFixture();
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    const run = f.db.transaction.bind(f.db);
    let inserts = 0;
    let release!: () => void;
    const hold = new Promise<void>(resolve => {
      release = resolve;
    });
    const write = jest.spyOn(f.db, 'transaction').mockImplementation(work =>
      run(tx =>
        work({
          ...tx,
          async execute(query, values) {
            if (query.includes('INSERT INTO saved_disease_possibility_refs')) {
              inserts++;
              await hold;
            }
            return tx.execute(query, values);
          },
        }),
      ),
    );
    try {
      const view = await mountOriginal(mode, reader);
      try {
        const pin = await screen.findByRole('button', { name: action });
        expect(pin).toBeEnabled();
        expect(await f.storage.listSavedGeneratedReportReferences()).toEqual(
          [],
        );
        await fireEvent.press(pin);
        await waitFor(() => expect(inserts).toBe(1));
        expect(screen.getByRole('button', { name: action })).toBeDisabled();
        await fireEvent.press(pin);
        expect(inserts).toBe(1);
        await act(async () => release());
        expect(await screen.findByText(kept)).toBeTruthy();
        const rows = await f.storage.listSavedGeneratedReportReferences();
        expect(rows).toHaveLength(1);
        expect(screen.getByRole('button', { name: kept })).toBeDisabled();
        expect(screen.queryByRole('button', { name: action })).toBeNull();
        expect(screen.getAllByText(kept)).toHaveLength(1);
        expect(announce).toHaveBeenCalledTimes(1);
        expect(announce).toHaveBeenCalledWith(kept);
        await fireEvent.press(screen.getByRole('button', { name: kept }));
        expect(inserts).toBe(1);
        expect(await f.storage.listSavedGeneratedReportReferences()).toEqual(
          rows,
        );
        expect(announce).toHaveBeenCalledTimes(1);
      } finally {
        await view.unmount();
      }
    } finally {
      release();
      write.mockRestore();
      announce.mockRestore();
      restore();
      f.close();
    }
  },
);

test.each(['inline', 'pushed'] as const)(
  'an already kept exact original reopens quietly: %s',
  async mode => {
    const { f, reader, original } = await fixture(':memory:');
    const restore = setForegroundFixture();
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    try {
      expect(
        await f.storage.bookmarkDiseasePossibilities({
          id: original.id,
          revision: fingerprint(original),
          current: () => true,
        }),
      ).toBe(true);
      const rows = await f.storage.listSavedGeneratedReportReferences();
      const view = await mountOriginal(mode, reader);
      try {
        expect(await screen.findByText(narrative)).toBeTruthy();
        expect(
          await screen.findByRole('button', { name: kept }),
        ).toBeDisabled();
        expect(screen.queryByRole('button', { name: action })).toBeNull();
        expect(announce).not.toHaveBeenCalled();
        expect(await f.storage.listSavedGeneratedReportReferences()).toEqual(
          rows,
        );
      } finally {
        await view.unmount();
      }
    } finally {
      announce.mockRestore();
      restore();
      f.close();
    }
  },
);
