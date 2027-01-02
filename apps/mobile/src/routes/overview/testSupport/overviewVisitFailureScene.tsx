import type { Appointment } from '@orot/domain';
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

function Scene({
  saved,
  ...props
}: OverviewVisitQuestionsOwner & { readonly saved: boolean }) {
  return (
    <VisitReplySurface store={props.store}>
      {useOverviewVisitQuestionsArtifact(
        props,
        saved ? <Text>{previousQuestion}</Text> : undefined,
      )}
    </VisitReplySurface>
  );
}

/** The next visit card with optional previous questions, and the reply bubble over
 * the same conversation. Synthetic data; no model is called. */
export async function visitFailureScene({
  saved = true,
}: { readonly saved?: boolean } = {}) {
  const f = await fixture();
  let currentProps: OverviewVisitQuestionsOwner = f.props;
  let view = await render(<Scene {...currentProps} saved={saved} />);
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
    async rerenderAppointment(appointment: Appointment | null) {
      currentProps = { ...currentProps, appointment };
      await act(async () => {
        await view.rerender(<Scene {...currentProps} saved={saved} />);
      });
    },
    async remountAfter(
      whileAway: () => Promise<void>,
      nextAppointment?: Appointment | null,
    ) {
      await view.unmount();
      await whileAway();
      if (nextAppointment !== undefined)
        currentProps = { ...currentProps, appointment: nextAppointment };
      view = await render(<Scene {...currentProps} saved={saved} />);
    },
    async close() {
      await view.unmount();
      f.close();
    },
  };
}
