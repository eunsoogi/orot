import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react-native';
import { ActionSheetIOS } from 'react-native';
import type { NavigationGlassAction } from '../../navigation/NavigationGlassSurface';
import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import { useModalRailActions } from '../useModalRailActions';
import { usePhotoViewerRail } from '../usePhotoViewerRail';
import { MeasuredModalGeometry } from '../MeasuredModalRail';
import { ConfirmActionDock } from '../ConfirmActionDock';
import { modalGeometry } from '../testSupport/modalWindowGeometry';

const action = (
  id: string,
  extra: Partial<NavigationGlassAction> = {},
): NavigationGlassAction => ({
  id,
  label: id,
  accessibilityLabel: id,
  testID: id,
  railAnchor: 'top',
  ...extra,
});
const remove = action('delete', { destructive: true });
const saving = [action('close'), action('save'), remove];
const editing = [action('close'), action('save'), action('edit'), remove];
const dock = () => screen.getByTestId('delete-sheet-dock');
const inset = { top: 20, bottom: 20 };
const mount = (
  actions: readonly NavigationGlassAction[],
  activate: (id: string) => void,
) => (
  <MeasuredModalGeometry>
    <RailSheet actions={actions} activate={activate} />
  </MeasuredModalGeometry>
);
function RailSheet({
  actions,
  activate,
}: {
  actions: readonly NavigationGlassAction[];
  activate: (id: string) => void;
}) {
  const rail = usePhotoViewerRail(inset, true);
  const placement = useModalRailActions(
    rail,
    actions,
    activate,
    'delete-sheet',
  );
  return (
    <ConfirmActionDock
      rail={rail}
      placement={placement}
      dockTestID="delete-sheet-dock"
    />
  );
}
function report(side: 'right' | 'left', visibleTop: number) {
  return fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        ...modalGeometry(side),
        dockedKeyboardFrame: {
          x: 0,
          y: visibleTop,
          width: 880,
          height: 760 - visibleTop,
        },
      },
    },
  );
}
const ids = () =>
  dock().props.actions.map(({ id }: NavigationGlassAction) => id);

/** The exact original decision order, including the destructive tail, is retained
 * through an edit transition. A physically shorter rail uses direct pages, not More. */
test.each(['left', 'right'] as const)(
  'keeps Close and Delete in original direct order on a measured %s rail',
  async side => {
    const activate = jest.fn();
    const more = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions');
    const view = await render(mount(saving, activate));
    try {
      await report(side, 235);
      expect(dock().props.layoutMode).toBe(side);
      expect(ids()).toEqual(['close', 'save', 'delete']);
      expect(dock().props.scrollRailPlan).toBeUndefined();
      const old = dock().props.onAction;
      const oldOwner = dock().props.railActionOwner;
      await view.rerender(mount(editing, activate));
      expect(dock().props.layoutMode).toBe(side);
      expect(dock().props.scrollRailPlan.pages).toEqual([
        ['close', 'save', 'edit'],
        ['delete'],
      ]);
      expect(ids()).toEqual(['close', 'save', 'edit', 'delete']);
      expect(dock().props.shortRailMountRequest.granted).toBe(false);
      await act(() =>
        old({ nativeEvent: { id: 'delete', railActionOwner: oldOwner } }),
      );
      await fireEvent(dock(), 'action', {
        nativeEvent: {
          id: 'delete',
          railActionOwner: dock().props.railActionOwner,
        },
      });
      expect(activate).not.toHaveBeenCalled();
      await reportShortRailMount(dock(), false, 1);
      await fireEvent(dock(), 'action', {
        nativeEvent: {
          id: 'delete',
          railActionOwner: dock().props.railActionOwner,
        },
      });
      expect(activate).not.toHaveBeenCalled();
      await reportShortRailMount(dock(), true, 2);
      expect(dock().props.shortRailMountRequest.granted).toBe(true);
      expect(
        screen.queryByTestId('navigation-page-action-overflow'),
      ).toBeNull();
      const prior = dock().props.onAction;
      const priorOwner = dock().props.railActionOwner;
      const priorRequest = dock().props.shortRailMountRequest;
      const priorPlan = dock().props.scrollRailPlan.identity;
      await report(side, 175);
      expect(dock().props.scrollRailPlan.pages).toEqual([
        ['close', 'save'],
        ['edit', 'delete'],
      ]);
      await act(() =>
        prior({ nativeEvent: { id: 'delete', railActionOwner: priorOwner } }),
      );
      expect(activate).not.toHaveBeenCalled();
      await fireEvent(dock(), 'shortRailMount', {
        nativeEvent: {
          request: priorRequest.request,
          plan: priorPlan,
          order: 3,
          mounted: true,
        },
      });
      expect(dock().props.shortRailMountRequest.granted).toBe(false);
      await reportShortRailMount(dock(), true, 4);
      await fireEvent(dock(), 'action', {
        nativeEvent: {
          id: 'delete',
          railActionOwner: dock().props.railActionOwner,
        },
      });
      expect(activate).toHaveBeenCalledTimes(1);
      expect(activate).toHaveBeenLastCalledWith('delete');
      await view.rerender(mount(saving, activate));
      expect(dock().props.scrollRailPlan.pages).toEqual([
        ['close', 'save'],
        ['delete'],
      ]);
      await reportShortRailMount(dock(), true, 5);
      await fireEvent(dock(), 'action', {
        nativeEvent: {
          id: 'close',
          railActionOwner: dock().props.railActionOwner,
        },
      });
      expect(activate).toHaveBeenCalledTimes(2);
      expect(activate).toHaveBeenLastCalledWith('close');
      expect(more).not.toHaveBeenCalled();
      expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
      expect(
        screen.queryByTestId('navigation-page-action-overflow'),
      ).toBeNull();
    } finally {
      await view.unmount();
      more.mockRestore();
    }
  },
);

test('nominal short sizing without an attached rail cannot grant a direct action', async () => {
  const rail = {
    side: 'right',
    top: 20,
    bottom: 20,
    height: 148,
  } as unknown as Parameters<typeof useModalRailActions>[0];
  const activate = jest.fn();
  const { result, unmount } = await renderHook(() =>
    useModalRailActions(rail, editing, activate, 'sheet'),
  );
  expect(result.current.scrollRailPlan).toBeUndefined();
  expect(result.current.actions).toEqual([]);
  result.current.activate('delete');
  expect(activate).not.toHaveBeenCalled();
  await unmount();
});
