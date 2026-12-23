import {
  cloneElement,
  createContext,
  useContext,
  type ReactElement,
} from 'react';
import type { ViewProps } from 'react-native';
import { t } from '../../i18n';
import { overviewMetricTitle } from './overviewMetricPresentation';
import type { OverviewMetric } from './metricSelection';
import type { useOverviewWidgetReorder } from './useOverviewWidgetReorder';

type WidgetOrder = {
  choice: OverviewMetric;
  index: number;
  total: number;
  reorder: ReturnType<typeof useOverviewWidgetReorder>;
};

export const OverviewWidgetOrder = createContext<WidgetOrder | null>(null);

/** Keep the existing live summary as the sole accessibility focus target.
 * Chart marks and controls are still independent descendants of the card. */
export function OverviewWidgetReorderHeader({
  children,
}: {
  children: ReactElement<ViewProps>;
}) {
  const order = useContext(OverviewWidgetOrder);
  if (!order) return children;
  const { choice, index, total, reorder } = order;
  return cloneElement(children, {
    accessible: true,
    accessibilityRole: 'adjustable',
    accessibilityLabel:
      children.props.accessibilityLabel ?? overviewMetricTitle(choice),
    accessibilityHint: t('overview.metricWidgetMoveHint'),
    accessibilityValue: {
      text: t('overview.metricReorderPosition', {
        position: index + 1,
        total,
      }),
    },
    accessibilityActions: [
      ...(index + 1 < total ? [{ name: 'increment' }] : []),
      ...(index > 0 ? [{ name: 'decrement' }] : []),
    ],
    onAccessibilityAction: ({ nativeEvent }) => {
      if (!reorder.canStart()) return;
      if (nativeEvent.actionName === 'increment' && index + 1 < total)
        reorder.move(index, index + 1).catch(() => {});
      if (nativeEvent.actionName === 'decrement' && index > 0)
        reorder.move(index, index - 1).catch(() => {});
    },
  });
}
