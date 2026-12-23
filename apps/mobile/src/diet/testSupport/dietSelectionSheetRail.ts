import { screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

export const dock = () => {
  const ordinary = screen.queryByTestId('navigation-page-action-surface');
  if (ordinary) return ordinary;
  const short = screen.getByTestId('navigation-right-rail');
  expect(short.props.scrollRailPlan).toBeDefined();
  return short;
};
export const taskActions = () =>
  dock().props.actions.filter((action: { id: string }) =>
    action.id.startsWith('page:'),
  );
export const card = () => screen.getByTestId(/^diet-meal-card-meal/);

/** Order, frames and neighbours of the actions as the native dock receives them. */
export function placement() {
  const {
    layoutMode,
    railTopInset,
    railBottomInset,
    railRightInset,
    scrollRailPlan,
  } = dock().props;
  const buttons = within(dock())
    .getAllByRole('button')
    .filter(button =>
      taskActions().some(
        (action: { testID?: string }) => action.testID === button.props.testID,
      ),
    );
  return {
    order: taskActions().map((action: { id: string }) => action.id),
    scrollRail: scrollRailPlan
      ? { clip: scrollRailPlan.clip, pages: scrollRailPlan.pages }
      : undefined,
    // VoiceOver follows the mounted order.
    spoken: buttons.map(button => button.props.testID),
    layoutMode,
    // Combined rail props describe root tabs; its measured clip is the task origin.
    railTopInset: scrollRailPlan?.clip.y ?? railTopInset,
    railBottomInset,
    railRightInset,
    settings: StyleSheet.flatten(
      screen.getByTestId('navigation-floating-settings').props.style,
    ),
    tabs: screen.getByTestId('navigation-right-rail').props.railTopInset,
    content: StyleSheet.flatten(
      screen.getByTestId('navigation-content-region').props.style,
    ),
  };
}
