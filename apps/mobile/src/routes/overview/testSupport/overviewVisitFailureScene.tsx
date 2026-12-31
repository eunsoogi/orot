import { useSyncExternalStore } from 'react';
import { Text } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { OverviewConversationSurface } from '../OverviewConversationSurface';
import {
  useOverviewVisitQuestionsArtifact,
  type OverviewVisitQuestionsOwner,
} from '../useOverviewVisitQuestionsArtifact';
import { create, fixture } from './overviewVisitContinuityFixture';

export const previousQuestion = '합성으로 만든 지난 진료 질문이에요.';
export const newQuestion = '이 기록을 진료에서 어떻게 확인하면 좋을까요?';

function Scene(props: OverviewVisitQuestionsOwner) {
  const { store } = props;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = snapshot.sessions.find(row => row.id === snapshot.activeId)!;
  return (
    <OverviewConversationSurface
      session={session}
      composer={null}
      mayShowReply
      onDismissError={() => store.dismissError(session.id)}
    >
      {useOverviewVisitQuestionsArtifact(
        props,
        <Text>{previousQuestion}</Text>,
      )}
    </OverviewConversationSurface>
  );
}

/** The next visit card with its previous questions, and the reply bubble over
 * the same conversation. Synthetic data; no model is called. */
export async function visitFailureScene() {
  const f = await fixture();
  const view = await render(<Scene {...f.props} />);
  return {
    f,
    session: () => f.store.getSnapshot().sessions[0]!,
    async press() {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await act(async () => {
        await fireEvent.press(screen.getByTestId(create));
      });
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    },
    /** What the person reads in both places. */
    shown() {
      const card = within(
        screen.getByTestId('overview-artifact-visit-questions'),
      );
      const bubble = screen.queryByTestId('overview-assistant-reply-bubble');
      return {
        card: card.queryByRole('alert')?.props.children as string | undefined,
        bubble: bubble
          ? within(bubble)
              .queryAllByText(/^/u)
              .map(node => node.props.children as string)
              .join(' | ')
          : undefined,
      };
    },
    async close() {
      await view.unmount();
      f.close();
    },
  };
}
