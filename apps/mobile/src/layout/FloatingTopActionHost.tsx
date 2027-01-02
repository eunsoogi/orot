import { useMemo, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  useMeasuredSurfaceFrame,
  useMeasuredSurfaceInsets,
} from '../navigation/MeasuredNavigationSurface';
import { floatingActionsOffset } from '../navigation/navigationCompactTopOcclusion';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import {
  FloatingTopActionRow,
  type FloatingTopAction,
} from './FloatingTopActionRow';
import {
  FloatingSettingsInsetContext,
  type FloatingSettingsLayout,
} from './floatingSettingsInset';
import {
  topActionClearance,
  topActionGutter,
  topActionLine,
  topActionRun,
  topActionTarget,
  topActionTitle,
} from './floatingTopActionGeometry';

/** Close of a window; the same action serves beside a side rail that is too short. */
export const topCloseAction = (
  id: string,
  testID: string,
  accessibilityLabel: string,
  label = accessibilityLabel,
): FloatingTopAction => ({
  id,
  label,
  accessibilityLabel,
  systemImageName: 'xmark',
  testID,
});

const noButtons: FloatingSettingsLayout = { inset: 0 };

/** Where the content of a window without a title starts beside no button. */
export function useTopActionClearance() {
  return topActionClearance(useWindowDimensions().fontScale);
}

/**
 * The shared rule for a window of its own: a modal, a sheet or a viewer. Its
 * buttons lie over `children` on the line that Settings has on a root screen,
 * counted from the safe edges of this window. Its title and its first content
 * leave them room; nothing is reserved when there are no buttons.
 */
export function FloatingTopActionHost({
  actions,
  onAction,
  testID = 'floating-modal-action-overlay',
  children,
}: {
  readonly actions: readonly FloatingTopAction[];
  readonly onAction: (id: string) => void;
  readonly testID?: string;
  readonly children: ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  const surface = useMeasuredSurfaceFrame();
  const insets = useMeasuredSurfaceInsets();
  const geometry = useNavigationGeometry();
  const count = actions.length;
  const top = topActionLine(fontScale) - topActionTarget / 2;
  const width = surface.width - insets.left - insets.right;
  const viewport = geometry?.viewportBounds;
  // A sheet away from the window edges has no camera or fold beside its buttons.
  const offset =
    geometry && viewport && count && viewport.width === surface.width
      ? floatingActionsOffset(
          {
            x: viewport.x + insets.left,
            y: viewport.y + insets.top,
            width,
            height: viewport.height,
          },
          geometry,
          top,
          topActionRun(count),
          0,
        )
      : 0;
  const layout = useMemo<FloatingSettingsLayout>(
    () =>
      count
        ? {
            inset: 0,
            title: topActionTitle(width, offset, count, fontScale),
            contentTop: topActionClearance(fontScale),
          }
        : noButtons,
    [count, fontScale, offset, width],
  );
  return (
    <View style={styles.host}>
      <FloatingSettingsInsetContext.Provider value={layout}>
        {children}
      </FloatingSettingsInsetContext.Provider>
      {count ? (
        <FloatingTopActionRow
          actions={actions}
          onAction={onAction}
          top={insets.top + top}
          trailing={topActionGutter + insets.right + offset}
          testID={testID}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ host: { flex: 1, minHeight: 0 } });
