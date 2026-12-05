import { act, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
} from '../testSupport/standaloneHealthSummaryFixture';
import { mountedSavedReport as mountedReport } from '../testSupport/mountedSavedReportDetail';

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

test('a displayed saved report stays visible while a Conversation records tool events', async () => {
  const m = await mountedReport();
  try {
    await m.toolEvents(3);
    expect(m.ui.getByText(original)).toBeVisible();
    expect(m.ui.queryByText(copy.unavailable)).toBeNull();
  } finally {
    await m.close();
  }
});

// #3142: the deleted row only falls inside the saved period, so the saved
// report row stays. Display results are not asserted here.
test('a committed deletion of an in-period row keeps the displayed report row', async () => {
  const m = await mountedReport();
  try {
    await m.toolEvents(1);
    await act(async () => {
      await createRecordRepository(m.f.protectedDatabase).delete(
        'health_observation',
        m.f.inside.id,
      );
      notifyLocalSourceDeleted('local', new Set([m.f.inside.id]));
    });
    expect(await m.f.body()).toEqual(expect.any(String));
  } finally {
    await m.close();
  }
});

test('a committed saved-material change rereads and keeps a report that still exists', async () => {
  const m = await mountedReport();
  try {
    await act(async () =>
      notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase),
    );
    await waitFor(() => expect(m.ui.getByText(original)).toBeVisible());
    expect(m.ui.queryByText(copy.unavailable)).toBeNull();
  } finally {
    await m.close();
  }
});

test('a committed saved-material change shows a report removed by the same commit as unavailable', async () => {
  const m = await mountedReport();
  try {
    // A direct removal with no source-deletion event; only the committed
    // saved-material notification reaches the open detail.
    await act(async () => {
      await m.f.protectedDatabase.execute(
        'DELETE FROM symptom_summary_runs WHERE id = ?',
        [m.f.row.id],
      );
      notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase);
    });
    await waitFor(() => expect(m.ui.getByText(copy.unavailable)).toBeVisible());
    expect(m.ui.queryByText(original)).toBeNull();
  } finally {
    await m.close();
  }
});

test('clearing local data removes the displayed report', async () => {
  const m = await mountedReport();
  try {
    await act(async () => notifyLocalDataCleared());
    expect(m.ui.getByText(copy.unavailable)).toBeVisible();
    expect(m.ui.queryByText(original)).toBeNull();
  } finally {
    await m.close();
  }
});

test('a replaced database owner does not keep showing the report after a committed change', async () => {
  const m = await mountedReport();
  try {
    m.f.replaceOwner();
    await act(async () =>
      notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase),
    );
    await waitFor(() => expect(m.ui.queryByText(original)).toBeNull());
  } finally {
    await m.close();
  }
});
