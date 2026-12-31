import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { closeSummaryStatements } from '../../storage/conversationSourceWithdrawals';
import {
  readSavedBookmarkStamps,
  unlinkSavedBookmark,
} from '../../storage/savedBookmarkIncarnations';
import { captureIndependentReadRevision } from '../../storage/protectedReadRevision';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { subscribeRecentMaterialChanges } from '../../storage/agentMemoryVisibilityEvents';
import { holdMockHealthSummaryProtection } from '../testSupport/standaloneHealthSummaryFixture';
import {
  fixture,
  mountOriginal,
  action,
  kept,
  narrative,
  setForegroundFixture,
} from '../testSupport/standalonePossibilityBookmarkFixture';

beforeEach(() => {
  holdMockHealthSummaryProtection();
});

test.each(['inline', 'pushed'] as const)(
  'removing only the exact stored link retires the kept action without removing the original: %s',
  async mode => {
    const { f, original, reader, database } = await fixture(':memory:', true);
    const restore = setForegroundFixture();
    const observed = jest.fn();
    const stop = subscribeRecentMaterialChanges(observed);
    try {
      expect(
        await f.storage.bookmarkDiseasePossibilities({
          id: original.id,
          revision: fingerprint(original),
          current: () => true,
        }),
      ).toBe(true);
      const view = await mountOriginal(mode, reader);
      try {
        expect(
          await screen.findByRole('button', { name: kept }),
        ).toBeDisabled();
        const stamp = (await readSavedBookmarkStamps(database)).find(
          row => row.kind === 'disease_possibilities' && row.id === original.id,
        )!;
        const revision = captureIndependentReadRevision(database)!;
        expect(stamp).toBeDefined();
        expect(revision).toBeDefined();
        const guard = {
          current: () => true,
          confirm: async () => true,
          catalogStillCurrent: revision.current,
        };
        observed.mockClear();
        await act(async () =>
          expect(await unlinkSavedBookmark(database, stamp, guard)).toBe(true),
        );
        expect(await f.storage.listSavedGeneratedReportReferences()).toEqual(
          [],
        );
        expect(await screen.findByText(narrative)).toBeTruthy();
        expect(observed).toHaveBeenCalledTimes(1);
        expect(
          await screen.findByRole('button', { name: action }),
        ).toBeEnabled();
        expect(screen.queryByRole('button', { name: kept })).toBeNull();
        const storage = createConversationArtifactStorage(database);
        await act(async () => {
          expect(
            await storage.bookmarkDiseasePossibilities({
              id: original.id,
              revision: fingerprint(original),
              current: () => true,
            }),
          ).toBe(true);
        });
        expect(observed).toHaveBeenCalledTimes(2);
        expect(
          await screen.findByRole('button', { name: kept }),
        ).toBeDisabled();
        const renewed = captureIndependentReadRevision(database)!;
        await act(async () => {
          expect(
            await unlinkSavedBookmark(database, stamp, {
              ...guard,
              catalogStillCurrent: renewed.current,
            }),
          ).toBe(false);
          expect(
            await storage.bookmarkDiseasePossibilities({
              id: original.id,
              revision: fingerprint(original),
              current: () => true,
            }),
          ).toBe(true);
        });
        expect(observed).toHaveBeenCalledTimes(2);
        expect(await storage.listSavedGeneratedReportReferences()).toHaveLength(
          1,
        );
        expect(screen.getByRole('button', { name: kept })).toBeDisabled();
      } finally {
        await view.unmount();
      }
    } finally {
      stop();
      restore();
      f.close();
    }
  },
);

test.each(['stale revision', 'closed marker'] as const)(
  'an exact stored row does not claim a kept original when %s',
  async invalid => {
    const { f, original, reader } = await fixture(':memory:');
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
      if (invalid === 'stale revision') {
        await f.db.execute(
          'UPDATE saved_disease_possibility_refs SET revision=? WHERE summary_id=?',
          ['synthetic obsolete revision', original.id],
        );
      } else {
        for (const sql of closeSummaryStatements(
          `SELECT '${original.id}' AS id`,
        ))
          await f.db.execute(sql);
      }
      const view = await mountOriginal('pushed', reader);
      try {
        expect(await screen.findByText(narrative)).toBeTruthy();
        expect(
          await screen.findByRole('button', { name: action }),
        ).toBeEnabled();
        expect(screen.queryByRole('button', { name: kept })).toBeNull();
        expect(announce).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByRole('button', { name: action }));
        expect(
          await screen.findByText('원본 보고서를 확인할 수 없어요.'),
        ).toBeTruthy();
        expect(screen.getByRole('button', { name: action })).toBeEnabled();
        expect(announce).not.toHaveBeenCalled();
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
