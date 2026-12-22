import type { Ref } from 'react';
import { StyleSheet, View } from 'react-native';
import { NativeGlassBackdrop } from '../../layout/NativeGlassBackdrop';
import { appRadii } from '../../layout/appRadii';
import { t } from '../../i18n';
import type { OverviewWidgetGridHost } from './overviewWidgetGridMeasurement';
import type { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';

type Slot = ReturnType<typeof overviewWidgetInsertionSlots>[number];

/** Show the exact drop slot behind the lifted card. It is measured as the drop
 * target but never takes the drag touch. */
export function OverviewWidgetInsertionMarker({
  marker,
  slot,
  total,
}: {
  readonly marker: Ref<OverviewWidgetGridHost>;
  readonly slot: Slot;
  readonly total: number;
}) {
  return (
    <View
      ref={marker}
      collapsable={false}
      accessible
      pointerEvents="none"
      accessibilityLabel={t('overview.metricReorderPosition', {
        position: slot.slot + 1,
        total,
      })}
      testID="overview-widget-insertion-slot"
      style={[
        styles.slot,
        { start: slot.x, top: slot.y, width: slot.width, height: slot.height },
      ]}
    >
      <NativeGlassBackdrop
        roundedBoxCornerRadius={appRadii.glass}
        testID="overview-widget-insertion-material"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  slot: {
    position: 'absolute',
  },
});
