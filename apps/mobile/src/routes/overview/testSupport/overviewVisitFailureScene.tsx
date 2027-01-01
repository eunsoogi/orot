import { Text } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  useOverviewVisitQuestionsArtifact,
  type OverviewVisitQuestionsOwner,
} from '../useOverviewVisitQuestionsArtifact';
import { create, fixture } from './overviewVisitContinuityFixture';
import {
  VisitReplySurface,
  shownVisitFailure,
} from './overviewVisitReplySurface';

export const previousQuestion = '합성으로 만든 지난 진료 질문이에요.';
export const newQuestion = '이 기록을 진료에서 어떻게 확인하면 좋을까요?';

function Scene(props: OverviewVisitQuestionsOwner) {
  return (
    <VisitReplySurface store={props.store}>
      {useOverviewVisitQuestionsArtifact(
        props,
        <Text>{previousQuestion}</Text>,
      )}
    </VisitReplySurface>
  );
}

/** The next visit card with its previous questions, and the reply bubble over
 * the same conversation. Synthetic data; no model is called. */
export async function visitFailureScene() {
  const f = await fixture();
  let view = await render(<Scene {...f.props} />);
  return {
    f,
    async press() {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await act(async () => {
        await fireEvent.press(screen.getByTestId(create));
      });
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    },
    shown: shownVisitFailure,
    async remountAfter(whileAway: () => Promise<void>) {
      await view.unmount();
      await whileAway();
      view = await render(<Scene {...f.props} />);
    },
    async close() {
      await view.unmount();
      f.close();
    },
  };
}
