import type { ReactNode } from 'react';
import type {
  NativeSyntheticEvent,
  StyleProp,
  ViewProps,
  ViewStyle,
} from 'react-native';
import type { NavigationScrollRailPlan } from './useMeasuredScrollRail';
import type {
  NativeShortRailMountReceipt,
  ShortRailMount,
} from './useShortRailMount';

export interface NavigationGlassAction {
  readonly id: string;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly testID: string;
  readonly systemImageName?: string;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly primary?: boolean;
  /** Danger tone wins over primary so a delete never renders as the brand action. */
  readonly destructive?: boolean;
  readonly railAnchor?: 'default' | 'top' | 'bottom';
  readonly selected?: boolean;
  /** Keeps root-only sizing and selected glass from leaking into contextual actions. */
  readonly rootTab?: boolean;
  readonly showsTitleWithSystemImage?: boolean;
  readonly titleBelowImage?: boolean;
  readonly layoutWidth?: number;
}

export interface NavigationGlassActionEvent {
  readonly id: string;
  readonly railActionOwner?: string;
}

export type NavigationGlassActionEventHandler = (
  event: NativeSyntheticEvent<NavigationGlassActionEvent>,
) => void;

export interface NavigationGlassSurfaceProps {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly fallbackStyle?: StyleProp<ViewStyle>;
  readonly clearChrome?: boolean;
  readonly testID: string;
  readonly actions?: readonly NavigationGlassAction[];
  readonly onAction?: NavigationGlassActionEventHandler;
  readonly layoutMode?: 'bottom' | 'left' | 'right';
  readonly railTopInset?: number;
  readonly railBackTopInset?: number;
  readonly railBottomInset?: number;
  readonly railRightInset?: number;
  /** Explicit window extent after keyboard avoidance, independent of React host bounds. */
  readonly railAvailableHeight?: number;
  readonly scrollRailPlan?: NavigationScrollRailPlan;
  readonly shortRailMount?: ShortRailMount;
  readonly actionPresentationRevision?: string;
  readonly bottomHeight?: number;
  readonly isPageDock?: boolean;
  readonly pageMetricsRequest?: {
    readonly revision: string;
    readonly actions: readonly NavigationGlassAction[];
  };
  readonly onPageMetrics?: (
    event: NativeSyntheticEvent<{
      revision: string;
      width: number;
      widths: number[];
      baselineWidths?: number[];
      heights: number[];
      category?: string;
    }>,
  ) => void;
}

export interface NavigationGlassNativeProps extends ViewProps {
  readonly geometryLayoutRevision?: string;
  readonly railActionOwner?: string;
  readonly actions?: readonly NavigationGlassAction[];
  readonly onAction?: NavigationGlassActionEventHandler;
  readonly layoutMode?: 'bottom' | 'left' | 'right';
  readonly railTopInset?: number;
  readonly railBackTopInset?: number;
  readonly railBottomInset?: number;
  readonly railRightInset?: number;
  readonly railAvailableHeight?: number;
  readonly scrollRailPlan?: NavigationScrollRailPlan;
  readonly shortRailMountRequest?: ShortRailMount['nativeRequest'];
  readonly onShortRailMount?: (
    event: NativeSyntheticEvent<NativeShortRailMountReceipt>,
  ) => void;
  readonly bottomHeight?: number;
  readonly isPageDock?: boolean;
  readonly pageMetricsRequest?: NavigationGlassSurfaceProps['pageMetricsRequest'];
  readonly onPageMetrics?: NavigationGlassSurfaceProps['onPageMetrics'];
}
