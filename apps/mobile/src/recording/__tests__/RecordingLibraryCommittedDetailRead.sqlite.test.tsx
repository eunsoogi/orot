import { act, render, screen } from '@testing-library/react-native';
import RecordingLibraryPanel from '../RecordingLibraryPanel';
import {
  recordingSummaryRaceHarness,
  resultGate,
} from '../testSupport/recordingSummaryRaceHarness';

const targetId = 'deleted-recording';
const retainedId = 'retained-recording';
const rowId = (id: string) => `recording-library-item-${id}`;

test.each([
  { delivery: 'published', audioCleanupPending: false },
  { delivery: 'held', audioCleanupPending: false },
  { delivery: 'published', audioCleanupPending: true },
  { delivery: 'held', audioCleanupPending: true },
] as const)(
  'detail deletion removes only the committed row with a $delivery first read and audioCleanupPending=$audioCleanupPending',
  async ({ delivery, audioCleanupPending }) => {
    const cleanup = resultGate();
    const fixture = await recordingSummaryRaceHarness(cleanup.wait);
    const remove = fixture.library.deleteRecordingFromDetail!;
    let pending: ReturnType<typeof remove> | undefined;
    const firstRead = resultGate();
    try {
      await fixture.seed(targetId, false);
      await fixture.seed(retainedId, false);
      const listOwnedSummaries = jest.fn(fixture.library.listOwnedSummaries!);
      let capturedIds: readonly string[] = [];
      if (delivery === 'held') {
        listOwnedSummaries.mockImplementationOnce(async () => {
          const snapshot = await fixture.library.listOwnedSummaries!();
          // The query completed before deletion. Delay only its delivery.
          capturedIds = snapshot.summaries.map(item => item.source.id);
          await firstRead.wait();
          return snapshot;
        });
      }
      const view = await render(
        <RecordingLibraryPanel
          observeDetailDeletion
          service={{ ...fixture.library, listOwnedSummaries }}
        />,
      );
      try {
        if (delivery === 'published')
          await screen.findByTestId(rowId(targetId));
        else {
          await firstRead.entered;
          expect(capturedIds).toContain(targetId);
        }

        await act(async () => {
          if (audioCleanupPending)
            fixture.failures.commit = new Error('Staged audio cleanup failed');
          pending = remove(targetId);
          await cleanup.entered;
        });
        expect(
          await fixture.repository.get('source_record', targetId),
        ).toBeNull();
        if (delivery === 'held') await act(async () => firstRead.release());

        expect(await screen.findByTestId(rowId(retainedId))).toBeVisible();
        expect(screen.queryByTestId(rowId(targetId))).toBeNull();
        // A stale read delivered during cleanup must not resurrect the source.
        await act(async () => {
          cleanup.release();
          await expect(pending).resolves.toMatchObject({ audioCleanupPending });
        });
        expect(screen.queryByTestId(rowId(targetId))).toBeNull();
        expect(screen.getByTestId(rowId(retainedId))).toBeVisible();
        if (audioCleanupPending) {
          await fixture.library.list();
          expect(fixture.audioOrder.slice(-2)).toEqual(['commit', 'reconcile']);
        }
      } finally {
        await act(async () => {
          firstRead.release();
          cleanup.release();
          await pending;
        });
        await view.unmount();
      }
    } finally {
      await fixture.database.closeAsync?.();
    }
  },
);

test('a failed detail deletion restores staged audio and keeps the row available for retry', async () => {
  const fixture = await recordingSummaryRaceHarness();
  try {
    await fixture.seed(targetId, false);
    const view = await render(
      <RecordingLibraryPanel observeDetailDeletion service={fixture.library} />,
    );
    try {
      await screen.findByTestId(rowId(targetId));
      const failure = new Error('Source delete failed');
      jest
        .spyOn(fixture.repository.sourceRecords, 'delete')
        .mockRejectedValueOnce(failure);
      await act(async () => {
        await expect(
          fixture.library.deleteRecordingFromDetail!(targetId),
        ).rejects.toBe(failure);
      });
      expect(fixture.audioOrder.slice(-2)).toEqual(['stage', 'restore']);
      expect(
        await fixture.repository.get('source_record', targetId),
      ).not.toBeNull();
      expect(screen.getByTestId(rowId(targetId))).toBeVisible();
      await act(async () => {
        await fixture.library.deleteRecordingFromDetail!(targetId);
      });
      expect(screen.queryByTestId(rowId(targetId))).toBeNull();
    } finally {
      await view.unmount();
    }
  } finally {
    await fixture.database.closeAsync?.();
  }
});
