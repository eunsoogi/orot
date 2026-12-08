import { act, render, screen, within } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { Appointment } from '@orot/domain';
import {
  appointment,
  now,
} from '../../agent/visitQuestions/testing/persistenceFixtures';
import {
  StartupOverviewViewReceipts,
  StartupVisitPreviewReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import type { StartupOverviewCommittedGroup } from '../../appEntry/startupOverviewSettlement';
import { theme } from '../../nextVisitQuestions/testSupport/fixtures';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { useOverviewVisitQuestionsArtifact } from './useOverviewVisitQuestionsArtifact';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';

jest.mock('../../ragConversation/conversationExecutionNative');

const card = 'overview-artifact-visit-questions';
const services = {
  resolveSource: () => undefined,
  registerVisitQuestionSource: (
    source: Parameters<AiFeatureServices['registerVisitQuestionSource']>[0],
  ) => source,
};

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(now) });
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

function mount(sessions: ReturnType<typeof createConversationSessions>) {
  const receipts: Array<StartupOverviewCommittedGroup | undefined> = [];
  const sink = {
    record: (group: string, state?: StartupOverviewCommittedGroup) => {
      if (group === 'savedVisitQuestions') receipts.push(state);
      return () => {};
    },
    selection: () => () => {},
  };
  function Visit({
    visit,
    saved,
  }: {
    visit: Appointment | null;
    saved?: React.ReactElement;
  }) {
    return useOverviewVisitQuestionsArtifact(
      {
        services,
        prepare: jest.fn(),
        theme,
        active: true,
        appointment: visit,
        store: sessions,
        onOpenSource: jest.fn(),
      },
      saved,
    );
  }
  const view = (visit: Appointment | null, saved?: React.ReactElement) => (
    <StartupOverviewViewReceipts.Provider value={sink}>
      <StartupVisitPreviewReceipt.Provider
        value={visit ? (saved ? 'ready' : 'verified-empty') : 'verified-empty'}
      >
        <Visit visit={visit} saved={saved} />
      </StartupVisitPreviewReceipt.Provider>
    </StartupOverviewViewReceipts.Provider>
  );
  return { receipts, view };
}

test('the Visit Questions card is withheld without an appointment and returns with one', async () => {
  const sessions = createConversationSessions();
  const { receipts, view } = mount(sessions);
  const rendered = await render(view(null));
  try {
    expect(screen.queryByTestId(card)).toBeNull();
    expect(screen.queryByTestId(`${card}-create`)).toBeNull();
    // Hiding is a settled empty state, never a pending startup read.
    expect(receipts).toContain('verified-empty');

    await act(async () => rendered.rerender(view(appointment)));
    expect(screen.getByTestId(card)).toBeVisible();
    expect(screen.getByTestId(`${card}-create`)).toBeVisible();

    await act(async () => rendered.rerender(view(null)));
    expect(screen.queryByTestId(card)).toBeNull();
  } finally {
    await rendered.unmount();
    sessions.dispose();
  }
});

test('saved Visit Questions for a selected appointment are shown unchanged', async () => {
  const sessions = createConversationSessions();
  const { receipts, view } = mount(sessions);
  const saved = <Text testID="saved-visit-preview">Saved question</Text>;
  const rendered = await render(view(appointment, saved));
  try {
    const widget = within(screen.getByTestId(card));
    expect(widget.getByTestId('saved-visit-preview')).toBeVisible();
    expect(widget.getByTestId(`${card}-body`)).toBeVisible();
    expect(receipts).toContain('ready');
  } finally {
    await rendered.unmount();
    sessions.dispose();
  }
});
