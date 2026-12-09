import { render } from '@testing-library/react-native';
import { NavigationGlassSurface } from '../NavigationGlassSurface';
import { NavigationPageActionButtons } from '../NavigationPageActionButtons';
import { NavigationPageActionDock } from '../NavigationPageActionDock';
import type { NavigationRouteAction } from '../useNavigationPrimaryAction';

/** #3317: a route action's hint reaches the Duo rail button; an unhinted one exposes none. */
const actions: NavigationRouteAction[] = [
  {
    id: 'export',
    label: 'Export',
    accessibilityLabel: 'Export 2 photos',
    accessibilityHint: 'Exports the chosen photos',
    testID: 'rail-export',
    systemImageName: 'square.and.arrow.up',
    onPress: jest.fn(),
  },
  {
    id: 'add',
    label: 'Add',
    accessibilityLabel: 'Add a photo',
    testID: 'rail-add',
    systemImageName: 'plus',
    onPress: jest.fn(),
  },
];

function renderRail() {
  return render(
    <NavigationPageActionDock
      actions={actions}
      capacity={2}
      disabled={false}
      isDarkAppearance={false}
      isRail
      routeKey="route"
      surface={NavigationGlassSurface}
      surfaceProps={{ layoutMode: 'right', railTopInset: 80 }}
    />,
  );
}

test('the native rail payload carries the hint only for a hinted action', async () => {
  const view = await renderRail();
  const surface = view.getByTestId('navigation-page-action-surface');
  const [exported, added] = surface.props.actions;
  expect(exported).toEqual(
    expect.objectContaining({
      id: 'page:export',
      accessibilityLabel: 'Export 2 photos',
      accessibilityHint: 'Exports the chosen photos',
    }),
  );
  // Unchanged payload for existing entries: no hint key at all.
  expect(added).toEqual(
    expect.objectContaining({
      id: 'page:add',
      accessibilityLabel: 'Add a photo',
    }),
  );
  expect(added).not.toHaveProperty('accessibilityHint');
});

function expectRailButtons(view: Awaited<ReturnType<typeof render>>) {
  expect(view.getByTestId('rail-export').props.accessibilityHint).toBe(
    'Exports the chosen photos',
  );
  expect(view.getByTestId('rail-add').props.accessibilityHint).toBeUndefined();
  // Order is untouched by the hint.
  expect(
    view.getAllByRole('button').map(button => button.props.testID),
  ).toEqual(['rail-export', 'rail-add']);
}

test('the native rail buttons expose the hint, and none for an unhinted action', async () => {
  expectRailButtons(await renderRail());
});

test('the React fallback rail buttons expose the hint, and none for an unhinted action', async () => {
  expectRailButtons(
    await render(
      <NavigationPageActionButtons
        actions={actions}
        disabled={false}
        isDarkAppearance={false}
        onPress={jest.fn()}
        rail={{ top: 80, right: 0 }}
      />,
    ),
  );
});
