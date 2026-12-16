import { fireEvent, screen, waitFor } from '@testing-library/react-native';

export function getSharedBack() {
  const visible = screen.queryByTestId('navigation-back');
  if (visible)
    return {
      kind: 'visible' as const,
      node: visible,
      enabled:
        visible.props.disabled !== true &&
        visible.props.accessibilityState?.disabled !== true,
    };
  const enabled = screen.queryByTestId(
    'navigation-compact-back-gesture-region',
  );
  return {
    kind: 'gesture' as const,
    node:
      enabled ??
      screen.getByTestId('navigation-compact-back-gesture-region-disabled'),
    enabled: Boolean(enabled),
  };
}

export function expectSharedBackEnabled(enabled = true) {
  expect(getSharedBack().enabled).toBe(enabled);
}

/** Drive the route's real platform action. A missing Duo Back must not masquerade as a compact gesture. */
export async function requestSharedBack() {
  const action = await waitFor(getSharedBack);
  if (action.kind === 'visible') await fireEvent.press(action.node);
  else await fireEvent(action.node, 'accessibilityEscape');
}
