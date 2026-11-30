import { render, screen } from '@testing-library/react-native';
import { useContext, type ReactNode } from 'react';
import { AppState, Text } from 'react-native';
import { useConversationVisibility } from '../aiFeatures/integration/useConversationVisibility';
import { ConversationOverviewVisibility } from './ConversationOverviewContent';
import { ConversationOverviewWorkspace } from './ConversationOverviewWorkspace';
import type { ConversationSession } from './conversationSessionTypes';

jest.mock('../routes/overview/OverviewConversationSurface', () => ({
  OverviewConversationSurface: ({ children }: { children: ReactNode }) =>
    children,
}));

const session: ConversationSession = {
  id: 1,
  title: 'Synthetic workspace',
  createdAt: '2026-01-01T00:00:00Z',
  draft: '',
  messages: [],
  pendingMessage: null,
  busy: false,
  error: '',
};

function Surface({ selected = true, covered = false }) {
  const entryCurrent = useConversationVisibility(
    () => selected,
    covered,
    false,
    true,
  );
  return (
    <ConversationOverviewWorkspace
      sourceActions={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
      session={session}
      isEntryCurrent={entryCurrent}
    >
      <Report action={entryCurrent()} />
    </ConversationOverviewWorkspace>
  );
}

function Report({ action }: { action: boolean }) {
  const view = useContext(ConversationOverviewVisibility);
  return (
    <Text>
      {view ? 'mounted' : 'covered'}-{action ? 'action' : 'inert'}
    </Text>
  );
}

test('the same selected dashboard stays visible to its lifecycle subscriber during a background render', async () => {
  const phase = AppState.currentState;
  try {
    AppState.currentState = 'active';
    const view = await render(<Surface />);
    expect(screen.getByText('mounted-action')).toBeVisible();
    AppState.currentState = 'background';
    await view.rerender(<Surface />);
    expect(screen.getByText('mounted-inert')).toBeVisible();
    AppState.currentState = 'active';

    await view.rerender(<Surface selected={false} />);
    expect(screen.getByText('covered-inert')).toBeVisible();
    await view.rerender(<Surface covered />);
    expect(screen.getByText('covered-inert')).toBeVisible();
  } finally {
    AppState.currentState = phase;
  }
});
