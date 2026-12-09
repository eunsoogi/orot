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
import { t } from '../../i18n';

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
    pending,
  }: {
    visit: Appointment | null;
    saved?: React.ReactElement;
    pending?: boolean;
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
      pending,
    );
  }
  const view = (
    visit: Appointment | null,
    saved?: React.ReactElement,
    pending?: boolean,
  ) => (
    <StartupOverviewViewReceipts.Provider value={sink}>
      <StartupVisitPreviewReceipt.Provider
        value={visit ? (saved ? 'ready' : 'verified-empty') : 'verified-empty'}
      >
        <Visit visit={visit} saved={saved} pending={pending} />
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

// An appointment that already started cannot be prepared for (ineligible).
const ineligible: Appointment = {
  ...appointment,
  effectiveAt: '2026-10-01T09:00:00+09:00',
  calendarEventSnapshot: appointment.calendarEventSnapshot && {
    ...appointment.calendarEventSnapshot,
    occurrenceDate: '2026-10-01T00:00:00Z',
  },
};

test('PM-confirmed (a): an ineligible appointment without saved questions withholds the card', async () => {
  const sessions = createConversationSessions();
  const rendered = await render(mount(sessions).view(ineligible));
  try {
    expect(screen.queryByTestId(card)).toBeNull();
  } finally {
    await rendered.unmount();
    sessions.dispose();
  }
});

test('PM-confirmed (a): an ineligible appointment with saved questions keeps the card', async () => {
  const sessions = createConversationSessions();
  const saved = <Text testID="saved-visit-preview">Saved question</Text>;
  const rendered = await render(mount(sessions).view(ineligible, saved));
  try {
    expect(
      within(screen.getByTestId(card)).getByTestId('saved-visit-preview'),
    ).toBeVisible();
  } finally {
    await rendered.unmount();
    sessions.dispose();
  }
});

test('PM-confirmed (b): a shown appointment being read again keeps the card', async () => {
  const sessions = createConversationSessions();
  const { view } = mount(sessions);
  const rendered = await render(view(appointment));
  try {
    await act(async () =>
      rendered.rerender(view(appointment, undefined, true)),
    );
    expect(screen.getByTestId(card)).toBeVisible();
  } finally {
    await rendered.unmount();
    sessions.dispose();
  }
});

test('PM-confirmed (b): an ineligible appointment without saved questions stays withheld while read again', async () => {
  const sessions = createConversationSessions();
  const { view } = mount(sessions);
  const rendered = await render(view(ineligible));
  try {
    await act(async () => rendered.rerender(view(ineligible, undefined, true)));
    expect(screen.queryByTestId(card)).toBeNull();
  } finally {
    await rendered.unmount();
    sessions.dispose();
  }
});

test('PM-confirmed (b): without an appointment a pending read stays withheld', async () => {
  const sessions = createConversationSessions();
  const rendered = await render(mount(sessions).view(null, undefined, true));
  try {
    expect(screen.queryByTestId(card)).toBeNull();
  } finally {
    await rendered.unmount();
    sessions.dispose();
  }
});

test('a disabled Visit Questions action states why it cannot create now', async () => {
  const sessions = createConversationSessions();
  const rendered = await render(mount(sessions).view(appointment));
  try {
    const action = screen.getByTestId(`${card}-create`);
    expect(action).toBeDisabled();
    expect(screen.getByTestId(`${card}-create-blocked`)).toHaveTextContent(
      t('overview.widget.blocked.conversation'),
    );
    expect(action).toHaveProp(
      'accessibilityHint',
      t('overview.widget.blocked.conversation'),
    );
  } finally {
    await rendered.unmount();
    sessions.dispose();
  }
});
