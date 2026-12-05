import { act, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { openGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
  standaloneHealthSummaryFixture as fixture,
} from '../testSupport/standaloneHealthSummaryFixture';
import { mountedSavedReport } from '../testSupport/mountedSavedReportDetail';

jest.mock('../readers', () => ({
  ...jest.requireActual('../readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

beforeEach(() => {
  nativeProtection();
});

const replacementText = 'Synthetic replacement database report text';

// Two databases hold a report with the same ID and creation time but a
// different body. A committed change after the first owner is replaced must
// retire the selection, not show the other database's body.
test.each(['visible', 'covered'] as const)(
  'a %s detail does not bind to a replacement database',
  async mode => {
    const m = await mountedSavedReport();
    const replacement = await fixture(replacementText);
    try {
      expect(replacement.row.id).toBe(m.f.row.id);
      expect(replacement.row.createdAt).toBe(m.f.row.createdAt);
      await replacement.revise(85);
      expect((await replacement.read())?.paragraphs).toContain(replacementText);
      if (mode === 'covered') await m.ui.rerender(m.scene(false));
      m.f.replaceOwner();
      jest
        .mocked(openGeneratedReportReader)
        .mockResolvedValue(replacement.reader);
      await act(async () =>
        notifyCommittedAgentMemoryVisibility(replacement.protectedDatabase),
      );
      if (mode === 'covered') await m.ui.rerender(m.scene(true));
      expect(m.ui.queryByText(original)).toBeNull();
      expect(m.ui.queryByText(replacementText)).toBeNull();
      expect(m.ui.getByText(copy.unavailable)).toBeVisible();
    } finally {
      await m.close();
      replacement.close();
    }
  },
);

// Only a deletion that removed the report hides it. Deleting a row that only
// falls inside the report's period (#3142) or an unrelated row outside it
// keeps the stored report row.
test.each(['cited', 'in-period', 'unrelated'] as const)(
  'a HealthKit deletion of the %s source matches the stored report',
  async mode => {
    const m = await mountedSavedReport();
    try {
      const records = createRecordRepository(m.f.protectedDatabase);
      if (mode === 'cited') await m.f.cite();
      const id =
        mode === 'unrelated' ? 'synthetic-unrelated-2012' : m.f.inside.id;
      if (mode === 'unrelated')
        await records.put('health_observation', {
          ...m.f.inside,
          id,
          effectiveAt: '2012-01-02T00:00:00Z',
        });
      const stored = await m.f.body();
      await m.toolEvents(1);
      await act(async () => {
        expect(
          await commitHealthKitChanges(records, async writer =>
            Number(await writer.delete('health_observation', id)),
          ),
        ).toBe(1);
      });
      if (mode === 'cited') {
        expect(await m.f.body()).toBeUndefined();
        await waitFor(() =>
          expect(m.ui.getByText(copy.unavailable)).toBeVisible(),
        );
        expect(m.ui.queryByText(original)).toBeNull();
      } else if (mode === 'in-period') {
        // Display revalidation is out of scope here; the row stays saved.
        expect(await m.f.body()).toBe(stored);
      } else {
        expect(await m.f.body()).toBe(stored);
        await waitFor(() => expect(m.ui.getByText(original)).toBeVisible());
        expect(m.ui.queryByText(copy.unavailable)).toBeNull();
      }
    } finally {
      await m.close();
    }
  },
);

test('committed changes in the background are read once after returning to the foreground', async () => {
  const listeners = new Set<(state: AppStateStatus) => void>();
  const subscribe = AppState.addEventListener.bind(AppState);
  const appState = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((type, listener) => {
      if (type !== 'change') return subscribe(type, listener);
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) } as never;
    });
  const m = await mountedSavedReport();
  try {
    const read = jest.spyOn(m.f.reader, 'read');
    const phase = (state: 'background' | 'active') => {
      AppState.currentState = state;
      for (const listener of listeners) listener(state);
    };
    await act(async () => phase('background'));
    await act(async () => {
      for (let index = 0; index < 3; index++)
        notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase);
    });
    expect(read).not.toHaveBeenCalled();
    await act(async () => phase('active'));
    expect(read).toHaveBeenCalledTimes(1);
    expect(m.ui.getByText(original)).toBeVisible();
  } finally {
    await m.close();
    appState.mockRestore();
  }
});
