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

/** Exercise the visible Back or its compact route's native accessibility Escape owner. */
export async function requestSharedBack() {
  const action = await waitFor(getSharedBack);
  if (action.kind === 'visible') {
    await fireEvent.press(action.node);
    return;
  }
  // The compact marker can own a touch responder, not VoiceOver Escape. RNTL
  // applies its touch admission to bubbled events from that marker, including
  // Escape, so start the event at the scene that actually receives it.
  let owner: typeof action.node | null = action.node;
  while (owner && typeof owner.props.onAccessibilityEscape !== 'function')
    owner = owner.parent;
  if (!owner)
    throw new Error('Expected the compact route to own accessibility Escape');
  await fireEvent(owner, 'accessibilityEscape');
}
