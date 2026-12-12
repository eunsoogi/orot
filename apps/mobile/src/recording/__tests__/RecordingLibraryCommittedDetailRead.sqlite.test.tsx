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
    const fixture = await recordingSummaryRaceHarness();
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
          await expect(
            fixture.library.deleteRecordingFromDetail!(targetId),
          ).resolves.toMatchObject({ audioCleanupPending });
        });
        expect(
          await fixture.repository.get('source_record', targetId),
        ).toBeNull();
        if (delivery === 'held') await act(async () => firstRead.release());

        expect(await screen.findByTestId(rowId(retainedId))).toBeVisible();
        expect(screen.queryByTestId(rowId(targetId))).toBeNull();
      } finally {
        await act(async () => firstRead.release());
        await view.unmount();
      }
    } finally {
      await fixture.database.closeAsync?.();
    }
  },
);
