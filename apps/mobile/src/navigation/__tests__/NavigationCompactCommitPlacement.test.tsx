import {
  RegisteredActionHeading,
  reportRegisteredActionHeading,
} from '../testSupport/registeredActionHeading';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Text, View } from 'react-native';
import { createNavigationController } from '../navigationController';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { useNavigationRouteActions } from '../useNavigationRouteActions';
import type { NavigationGeometryPayload } from '../navigationGeometry';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';
import { useNavigationLeaveStateRegistration } from '../useNavigationLeaveStateRegistration';

jest.mock('react-native-safe-area-context', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0, true),
);

const roomy: NavigationGeometryPayload = {
  windowBounds: { x: 0, y: 0, width: 390, height: 840 },
  safeAreaInsets: { top: 55, left: 0, right: 0, bottom: 20 },
  reservedRegionsSupported: true,
  reservedRegions: [],
};
const save = jest.fn();
const cancel = jest.fn();

function SettingsChoice({ blocked }: { readonly blocked: boolean }) {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: true,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  useNavigationRouteActions([
    {
      id: 'save',
      label: 'Save',
      accessibilityLabel: 'Save',
      systemImageName: 'checkmark',
      testID: 'verify-save',
      disabled: blocked,
      directCommit: {
        kind: 'save',
        reason: blocked ? 'Still must review' : null,
      },
      onPress: save,
    },
    {
      id: 'cancel',
      label: 'Cancel',
      accessibilityLabel: 'Cancel',
      systemImageName: 'xmark',
      testID: 'verify-cancel',
      directCommit: { kind: 'cancel' },
      onPress: cancel,
    },
  ]);
  return (
    <View testID="choice-route">
      <RegisteredActionHeading />
    </View>
  );
}

async function enter(blocked = false) {
  const nav = createNavigationController<'root' | 'choice'>('root');
  nav.push('choice');
  await render(
    <NavigationRouteAdapter controller={nav} compactChrome>
      {({ route }) =>
        route.name === 'choice' ? (
          <SettingsChoice blocked={blocked} />
        ) : (
          <Text>Root</Text>
        )
      }
    </NavigationRouteAdapter>,
  );
  await screen.findByTestId('choice-route');
}

async function geometry(payload: NavigationGeometryPayload) {
  const current = screen
    .getAllByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    })
    .at(-1);
  if (!current) throw new Error('No active mounted navigation geometry sensor');
  await fireEvent(current, 'geometryChange', { nativeEvent: payload });
}

test('compact moves one protected commit from fallback to top and back when clipped', async () => {
  save.mockClear();
  cancel.mockClear();
  await enter(true);
  // Before geometry arrives the existing measured bottom dock owns this draft.
  const initial = within(
    await screen.findByTestId('navigation-bottom-single-row'),
  );
  expect(initial.getByTestId('verify-save')).toBeDisabled();
  expect(initial.getByTestId('verify-cancel')).toBeVisible();
  expect(screen.getAllByTestId('verify-save')).toHaveLength(1);
  expect(screen.getAllByTestId('verify-cancel')).toHaveLength(1);
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
  expect(screen.queryByTestId('feature-model-commit')).toBeNull();
  await geometry(roomy);
  await reportRegisteredActionHeading(390, 840);
  const top = screen.getByTestId('navigation-top-chrome');
  expect(within(top).getByTestId('verify-save')).toBeDisabled();
  expect(screen.getAllByTestId('verify-save')).toHaveLength(1);
  expect(screen.getAllByTestId('verify-cancel')).toHaveLength(1);
  expect(screen.getByText('Still must review')).toBeVisible();
  await fireEvent.press(within(top).getByTestId('verify-save'));
  expect(save).not.toHaveBeenCalled();
  expect(within(top).queryByTestId('navigation-back')).toBeNull();
  expect(screen.queryByTestId('navigation-back')).toBeNull();
  await geometry({
    ...roomy,
    viewportBounds: { x: 0, y: 0, width: 59, height: 840 },
  });
  await reportRegisteredActionHeading(59, 840, 39);
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
  const fallback = within(screen.getByTestId('navigation-direct-pending-dock'));
  expect(
    fallback.getAllByTestId('verify-save', { includeHiddenElements: true }),
  ).toHaveLength(1);
  expect(
    fallback.getAllByTestId('verify-cancel', { includeHiddenElements: true }),
  ).toHaveLength(1);
  expect(screen.getByText('Still must review')).toBeVisible();
  expect(screen.queryByTestId('navigation-back')).toBeNull();
  const pager = fallback.getByTestId('navigation-floating-action-pages');
  await fireEvent.scroll(pager, {
    nativeEvent: { contentOffset: { x: 0, y: 0 } },
  });
  expect(fallback.getByTestId('verify-save')).toBeDisabled();
  await fireEvent.press(fallback.getByTestId('verify-save'));
  expect(save).not.toHaveBeenCalled();
  await fireEvent.scroll(pager, {
    nativeEvent: { contentOffset: { x: 44, y: 0 } },
  });
  await fireEvent.press(fallback.getByTestId('verify-cancel'));
  expect(cancel).toHaveBeenCalledTimes(1);
});

test.each([
  ['left', leftSplitGeometry],
  ['right', openGeometry],
] as const)(
  'keeps one commit on the admitted %s Duo rail',
  async (side, measured) => {
    save.mockClear();
    await enter();
    await geometry({ ...measured, navigationSide: side });
    const dock = screen.getByTestId('navigation-page-action-surface');
    expect(dock).toHaveProp('layoutMode', side);
    expect(within(dock).getByTestId('verify-save')).toBeVisible();
    expect(screen.getAllByTestId('verify-save')).toHaveLength(1);
    expect(screen.getAllByTestId('verify-cancel')).toHaveLength(1);
    expect(screen.queryByTestId('feature-model-commit')).toBeNull();
    await act(async () => {
      await fireEvent.press(within(dock).getByTestId('verify-save'));
    });
    expect(save).toHaveBeenCalledTimes(1);
  },
);
