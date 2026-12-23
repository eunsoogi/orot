import type { ComponentRef, ReactNode, Ref } from 'react';
import {
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
  type LayoutChangeEvent,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import {
  ModalActionRun,
  floatingModalActionTarget as target,
} from './FloatingModalActionHeader';
import { pageHeadingHorizontalInset } from './pageHeadingPresentation';
import { appSpacing } from './appSpacing';
import type { ModalBodyTopClearance } from './measuredModalActionLayout';
import { useMeasuredModalActionLayout } from './useMeasuredModalActionLayout';

export interface ModalCompactActions {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly disabled?: boolean;
  readonly symbol?: string;
  readonly gutter?: number;
  readonly companion?: {
    readonly action: NavigationGlassAction & {
      readonly neutralSelection?: true;
    };
    readonly onPress: () => void;
  };
}

/** Both the measured floating overlay and the stock compact bottom dock are
 * siblings of the existing modal body. A real title may lend its natural
 * band; titleless scroll bodies never pay for a fictitious top header. */
export function MeasuredModalActionSurface({
  close,
  railRecovery,
  heading,
  headingStyle,
  contentStyle,
  contentTestID,
  contentRef,
  onContentLayout,
  bodyTopClearance,
  children,
}: {
  readonly close?: ModalCompactActions;
  /** Exact existing rail actions, after the attached host cannot mount them.
   * Only a proven bottom fit may recover them; no stock or top speculation. */
  readonly railRecovery?: {
    readonly actions: readonly NavigationGlassAction[];
    readonly onAction: (id: string) => void;
    readonly testID: string;
  };
  readonly heading?: ReactNode;
  readonly headingStyle?: StyleProp<ViewStyle>;
  readonly contentStyle?: StyleProp<ViewStyle>;
  readonly contentTestID?: string;
  readonly contentRef?: Ref<ComponentRef<typeof View>>;
  readonly onContentLayout?: (event: LayoutChangeEvent) => void;
  readonly bodyTopClearance?: ModalBodyTopClearance;
  readonly children: ReactNode;
}) {
  const gutter = close?.gutter ?? pageHeadingHorizontalInset;
  const hasHeading = heading != null;
  const companion = close?.companion;
  const count = railRecovery?.actions.length ?? (companion ? 2 : 1);
  const measurement = useMeasuredModalActionLayout(
    Boolean(close || railRecovery),
    hasHeading,
    count,
    gutter,
    bodyTopClearance,
  );
  const fit = measurement.layout;
  const actions: readonly NavigationGlassAction[] =
    railRecovery?.actions ??
    (close
      ? [
          {
            id: 'modal-close',
            label: close.label,
            accessibilityLabel: close.label,
            systemImageName: close.symbol ?? 'xmark',
            disabled: close.disabled,
            testID: close.testID ?? 'floating-modal-close',
          },
          ...(companion ? [companion.action] : []),
        ]
      : []);
  const activate =
    railRecovery?.onAction ??
    ((id: string) =>
      id === 'modal-close' ? close?.onPress() : companion?.onPress());
  const insets = useSafeAreaInsets();
  const pendingWidth =
    measurement.width === undefined
      ? undefined
      : measurement.width - insets.left - insets.right;
  const pendingCount =
    pendingWidth === undefined
      ? undefined
      : Math.floor((pendingWidth + appSpacing.sm) / (target + appSpacing.sm));
  const pendingVisible = Math.min(count, pendingCount ?? count);
  const pendingRunWidth =
    pendingVisible * target + Math.max(0, pendingVisible - 1) * appSpacing.sm;
  const pendingGutter =
    pendingWidth === undefined
      ? gutter
      : Math.max(0, Math.min(gutter, pendingWidth - pendingRunWidth));
  return (
    <View
      ref={measurement.host}
      collapsable={false}
      onLayout={measurement.onLayout('host')}
      style={styles.fill}
      testID="measured-modal-action-surface"
    >
      <View
        ref={contentRef}
        collapsable={false}
        onLayout={onContentLayout}
        style={[styles.fill, contentStyle]}
        testID={contentTestID}
      >
        {hasHeading && (
          <View
            ref={measurement.heading}
            collapsable={false}
            onLayout={measurement.onLayout('heading')}
            style={[styles.heading, headingStyle]}
            testID="measured-modal-natural-heading"
          >
            {heading}
          </View>
        )}
        <View
          ref={measurement.body}
          collapsable={false}
          onLayout={measurement.onLayout('body')}
          style={styles.fill}
          testID="measured-modal-action-body"
        >
          {children}
        </View>
      </View>
      {(close || railRecovery) &&
        (fit?.top && !railRecovery ? (
          <ModalActionRun
            actions={actions}
            onAction={activate}
            gutter={gutter}
            fitted={{
              start: fit.top.start,
              top: fit.top.top,
              width: fit.top.width,
            }}
            pageSize={fit.top.pageSize}
            isPlacementCurrent={measurement.isCurrent}
            testID="floating-modal-action-overlay"
          />
        ) : fit?.bottom ? (
          <ModalActionRun
            actions={actions}
            onAction={activate}
            gutter={gutter}
            inDock
            fitted={{
              alignSelf: 'flex-start',
              marginStart: fit.bottom.start,
              marginBottom: fit.bottom.bottom,
              width: fit.bottom.width,
            }}
            pageSize={fit.bottom.pageSize}
            isPlacementCurrent={measurement.isCurrent}
            testID={railRecovery?.testID ?? 'modal-direct-bottom-dock'}
          />
        ) : !railRecovery &&
          !fit &&
          measurement.canUseStockDock &&
          (pendingCount === undefined || pendingCount > 0) ? (
          // While awaiting a window measurement, the existing direct compact
          // fallback participates in the native safe layout, never a top strip.
          <SafeAreaView edges={['bottom', 'left', 'right']}>
            <ModalActionRun
              actions={actions}
              onAction={activate}
              gutter={gutter}
              inDock
              fitted={{ marginEnd: pendingGutter }}
              pageSize={pendingCount}
              isPlacementCurrent={measurement.stockIsCurrent}
              testID="modal-direct-bottom-dock"
            />
          </SafeAreaView>
        ) : null)}
    </View>
  );
}
const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0, minHeight: 0 },
  heading: { alignSelf: 'flex-start', maxWidth: '100%' },
});
