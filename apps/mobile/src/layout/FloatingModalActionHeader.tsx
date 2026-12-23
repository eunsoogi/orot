import { useContext, useLayoutEffect, useRef } from 'react';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from '../navigation/NavigationWindowActionAttachment';
import { I18nManager, type StyleProp, type ViewStyle } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import {
  MeasuredFloatingActions,
  measuredFloatingActionTarget,
} from './MeasuredFloatingActions';
import { pageHeadingHorizontalInset } from './pageHeadingPresentation';

export const floatingModalActionTarget = measuredFloatingActionTarget;
/** An already owned modal uses the same direct targets as the route overlay. */
export function ModalActionRun({
  actions,
  onAction,
  gutter,
  top = 0,
  fitted,
  inDock,
  pageSize,
  isPlacementCurrent,
  testID,
}: {
  readonly actions: readonly NavigationGlassAction[];
  readonly onAction: (id: string) => void;
  readonly gutter: number;
  readonly top?: number;
  readonly fitted?: StyleProp<ViewStyle>;
  readonly inDock?: boolean;
  readonly pageSize?: number;
  readonly isPlacementCurrent?: () => boolean;
  readonly testID: string;
}) {
  const observation = useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const lease = useRef<object | undefined>(undefined);
  const render = {};
  useLayoutEffect(() => {
    lease.current = render;
    return () => {
      if (lease.current === render) lease.current = undefined;
    };
  });
  return (
    <MeasuredFloatingActions
      actions={actions}
      position={fitted ?? { top, end: gutter }}
      inDock={inDock}
      pageSize={pageSize}
      activate={onAction}
      isCurrent={() =>
        lease.current === render &&
        (isPlacementCurrent?.() ?? true) &&
        isCurrent(epoch) &&
        !observation.presentationDetached &&
        observation.isReadingCurrent(observation.geometry)
      }
      testID={testID}
    />
  );
}

export function FloatingModalPageActions({
  actions,
  onAction,
  gutter = pageHeadingHorizontalInset,
  insets,
  fitted,
  testID,
}: {
  readonly actions: readonly NavigationGlassAction[];
  readonly onAction: (id: string) => void;
  readonly gutter?: number;
  readonly insets: Pick<EdgeInsets, 'top' | 'left' | 'right'>;
  readonly fitted?: { readonly start: number; readonly top: number };
  readonly testID: string;
}) {
  return (
    <ModalActionRun
      actions={actions}
      onAction={onAction}
      gutter={gutter + (I18nManager.isRTL ? insets.left : insets.right)}
      top={insets.top}
      fitted={fitted}
      testID={testID}
    />
  );
}
