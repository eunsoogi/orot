import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';
import { t } from '../../i18n';
import { overviewMetricTitle } from './overviewMetricPresentation';
import type { OverviewMetric } from './metricSelection';
import type { useOverviewWidgetReorder } from './useOverviewWidgetReorder';
import type { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';

export const OverviewReorderGrip = createContext<ReactNode>(null);

export function OverviewWidgetReorderHeader({
  children,
}: {
  children: ReactNode;
}) {
  const grip = useContext(OverviewReorderGrip);
  return grip ? (
    <View style={styles.header}>
      <View style={styles.title}>{children}</View>
      {grip}
    </View>
  ) : (
    children
  );
}

export function OverviewWidgetReorderGrip({
  choice,
  index,
  total,
  reorder,
  makeSlots,
}: {
  choice: OverviewMetric;
  index: number;
  total: number;
  reorder: ReturnType<typeof useOverviewWidgetReorder>;
  makeSlots: () => ReturnType<typeof overviewWidgetInsertionSlots>;
}) {
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={t('overview.metricReorder', {
        metric: overviewMetricTitle(choice),
      })}
      accessibilityHint={t('overview.metricReorderHint')}
      accessibilityValue={{
        text: t('overview.metricReorderPosition', {
          position: index + 1,
          total: total,
        }),
      }}
      accessibilityActions={[
        ...(index + 1 < total ? [{ name: 'increment' }] : []),
        ...(index > 0 ? [{ name: 'decrement' }] : []),
      ]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (!reorder.canStart()) return;
        const target =
          index + (nativeEvent.actionName === 'increment' ? 1 : -1);
        if (
          (nativeEvent.actionName === 'increment' ||
            nativeEvent.actionName === 'decrement') &&
          target >= 0 &&
          target < total
        )
          reorder.move(index, target).catch(() => {});
      }}
      onStartShouldSetResponder={() =>
        reorder.canStart() && makeSlots().length > 0
      }
      onResponderGrant={event =>
        reorder.begin(index, event.nativeEvent, makeSlots())
      }
      onResponderMove={event => reorder.update(event.nativeEvent, false)}
      onResponderRelease={event => reorder.update(event.nativeEvent, true)}
      onResponderTerminate={reorder.stop}
      onTouchStart={event => {
        if (event.nativeEvent.touches.length > 1) reorder.stop();
      }}
      style={styles.grip}
      testID={`overview-widget-drag-${choice}`}
    >
      <AppSymbol
        name="line.3.horizontal"
        size={18}
        color={appColors.secondary}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start' },
  title: { flex: 1, minWidth: 0 },
  grip: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
