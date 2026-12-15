import '../../../test-support/mocks/conversationExecution';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { OverviewPreparedVisits } from '../OverviewPreparedVisits';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { ManualVisitTargetPanels } from '../../ragConversation/ManualVisitTargetPanels';

let mockFocused = true;
const mockRead = jest.fn();
let mockMessages: readonly unknown[] = [];
const initialAppState = AppState.currentState;
beforeEach(() => {
  mockMessages = [];
  mockRead.mockClear();
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = initialAppState;
});
jest.mock('@react-navigation/native', () =>
  require('../../../test-support/navigationMock').navigationMock(
    () => mockFocused,
  ),
);
jest.mock('../../ragConversation/ManualVisitRecords', () => ({
  ManualVisitRecords: ({
    appointmentId,
    embedded,
    onlyDeletedSources,
  }: {
    appointmentId: string;
    embedded?: boolean;
    onlyDeletedSources?: boolean;
  }) => {
    const { Text } = require('react-native');
    require('react').useEffect(() => {
      mockRead(appointmentId);
    }, [appointmentId]);
    return (
      <Text
        accessibilityHint={embedded ? 'embedded' : 'standalone'}
      >{`${onlyDeletedSources ? 'detached' : 'prepared'}:${appointmentId}`}</Text>
    );
  },
}));
jest.mock('../../ragConversation/ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: ({ appointmentId }: { appointmentId: string }) => {
    const { Text } = require('react-native');
    return <Text>{`recap:${appointmentId}`}</Text>;
  },
}));
const session = { id: 0, messages: [], restoring: false };
const store = {
  toolSourceSessionId: () => null,
  entryContextForSession: () => undefined,
};
jest.mock('../../ragConversation/ConversationSessionsContext', () => ({
  useConversationSessions: () => store,
}));
jest.mock('../../ragConversation/useConversationPresentationSnapshot', () => ({
  useConversationPresentationSnapshot: () => ({
    activeId: 0,
    sessions: [{ ...session, messages: mockMessages }],
  }),
}));

test('keeps the prepared card mounted through inactive, background and tab changes', async () => {
  let change: (state: string) => void = () => {};
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((event, callback) => {
      if (event === 'change') change = callback as typeof change;
      return { remove: jest.fn() };
    });
  let reportProtection:
    ((event: ConversationExecutionEvent) => void) | undefined;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    begin: async () => true,
    end: () => {},
    isActive: async () => true,
    protectedDataAvailable: async () => true,
    subscribe(callback) {
      reportProtection = callback;
      return () => {};
    },
  });
  const view = await render(
    <OverviewPreparedVisits appointmentId="synthetic-visit" />,
  );
  expect(screen.getByText('prepared:synthetic-visit')).toBeTruthy();
  expect(
    screen.getByText('prepared:synthetic-visit').props.accessibilityHint,
  ).toBe('embedded');
  expect(screen.queryByText('recap:synthetic-visit')).toBeNull();
  const card = screen.getByText('prepared:synthetic-visit');
  await act(async () => change('inactive'));
  expect(screen.getByText('prepared:synthetic-visit')).toBe(card);
  await act(async () => change('background'));
  expect(screen.getByText('prepared:synthetic-visit')).toBe(card);
  await act(async () => change('active'));
  expect(screen.getByText('prepared:synthetic-visit')).toBeTruthy();
  mockFocused = false;
  await screen.rerender(
    <OverviewPreparedVisits appointmentId="synthetic-visit" />,
  );
  expect(screen.getByText('prepared:synthetic-visit')).toBe(card);
  expect(mockRead).toHaveBeenCalledTimes(1);
  mockFocused = true;
  await act(async () =>
    reportProtection?.({ kind: 'protectedData', available: false }),
  );
  expect(screen.getByText('prepared:synthetic-visit')).toBe(card);
  expect(mockRead).toHaveBeenCalledTimes(1);
  await view.unmount();
  listener.mockRestore();
  jest.mocked(conversationExecutionNative).mockReset();
});

test('conversation retains recap results without duplicating the moved preparation editor', async () => {
  await render(
    <ManualVisitTargetPanels
      content="recaps"
      appointmentId="synthetic-visit"
      store={store as never}
      sessionId={0}
      session={session as never}
      messages={[]}
      compact={false}
      disclaimer=""
    />,
  );
  expect(screen.getByText('recap:synthetic-visit')).toBeTruthy();
  expect(screen.getByText('detached:synthetic-visit')).toBeTruthy();
  expect(screen.queryByText('prepared:synthetic-visit')).toBeNull();
});

test('only reads the appointment actually shown by Overview, not another conversation visit', async () => {
  mockMessages = [
    {
      visitQuestions: {
        appointment: { id: 'december-visit' },
        review: { expectedSavedQuestions: [] },
      },
    },
  ];
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
  const view = await render(
    <OverviewPreparedVisits appointmentId="earlier-visit" />,
  );
  try {
    expect(screen.getByText('prepared:earlier-visit')).toBeTruthy();
    expect(screen.queryByText('prepared:december-visit')).toBeNull();
    await view.rerender(<OverviewPreparedVisits />);
    expect(screen.queryByText('prepared:earlier-visit')).toBeNull();
    expect(screen.queryByText('prepared:december-visit')).toBeNull();
  } finally {
    await view.unmount();
    listener.mockRestore();
  }
});
