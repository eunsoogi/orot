import { act, render, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import {
  startedToolEvent,
  syntheticTurn,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
  standaloneHealthSummaryFixture as fixture,
} from '../testSupport/standaloneHealthSummaryFixture';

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

/** Mounts the production detail destination over a real saved summary whose
 * guarded connection is shared with a synthetic Conversation. */
async function mountedReport() {
  const f = await fixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  await f.revise(85);
  jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
  const conversation = createConversationArtifactStorage(f.protectedDatabase);
  await conversation.createSession(
    syntheticTurn.sessionId,
    await conversation.currentGeneration(),
  );
  const ui = await render(
    <NavigationMotionContext.Provider value>
      <GeneratedReportDetailDestination active row={f.row} />
    </NavigationMotionContext.Provider>,
  );
  expect(await ui.findByText(original)).toBeVisible();
  return {
    f,
    ui,
    async toolEvents(count: number) {
      for (let order = 1; order <= count; order++)
        await act(() =>
          conversation.appendToolEvent({
            ...syntheticTurn,
            event: { ...startedToolEvent, callId: `call-${order}`, order },
          }),
        );
    },
    async close() {
      await ui.unmount();
      AppState.currentState = previous;
      f.close();
    },
  };
}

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

test('a committed source deletion that removes the displayed report shows it unavailable', async () => {
  const m = await mountedReport();
  try {
    await m.toolEvents(1);
    // The production guarded connection deletes the source; the summary
    // retention trigger removes the report in the same commit.
    await act(async () => {
      await createRecordRepository(m.f.protectedDatabase).delete(
        'health_observation',
        m.f.inside.id,
      );
      notifyLocalSourceDeleted('local', new Set([m.f.inside.id]));
    });
    await waitFor(() => expect(m.ui.getByText(copy.unavailable)).toBeVisible());
    expect(m.ui.queryByText(original)).toBeNull();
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
