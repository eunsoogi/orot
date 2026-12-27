import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import { act, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
} from '../testSupport/standaloneHealthSummaryFixture';
import { mountedSavedReport } from '../testSupport/mountedSavedReportDetail';

beforeEach(() => {
  nativeProtection();
});

test.each(['active', 'background'] as const)(
  'cited source deletion keeps the visible body of an in-flight refresh during %s',
  async phase => {
    const m = await mountedSavedReport();
    const readers = jest.spyOn(m.f.reader, 'read');
    const captured = await m.f.read();
    if (!captured) throw new Error('missing seed report');
    let release!: () => void;
    let resolveEntry!: () => void;
    const wait = new Promise<void>(done => {
      release = done;
    });
    const entered = new Promise<void>(done => {
      resolveEntry = done;
    });
    try {
      readers.mockImplementationOnce(async () => {
        resolveEntry();
        await wait;
        return captured;
      });
      await act(async () => {
        notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase);
        await entered;
      });
      AppState.currentState = phase;
      await m.f.cite();
      const records = createRecordRepository(m.f.protectedDatabase);
      await act(async () =>
        expect(
          await commitHealthKitChanges(records, async w =>
            Number(await w.delete('health_observation', m.f.inside.id)),
          ),
        ).toBe(1),
      );
      expect(await m.f.body()).toBeDefined();
      expect(m.ui.getByText(original)).toBeVisible();
      await act(async () => release());
      AppState.currentState = 'active';
      await m.ui.rerender(m.scene(true));
      await waitFor(() => expect(m.ui.getByText(original)).toBeVisible());
      expect(m.ui.queryByText(copy.unavailable)).toBeNull();
    } finally {
      release();
      await m.close();
    }
  },
);
