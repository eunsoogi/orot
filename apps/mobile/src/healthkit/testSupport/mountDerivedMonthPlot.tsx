import type { ComponentProps } from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { HealthRecordsMonthChartPanel } from '../HealthRecordsMonthChartPanel';
import { ChartTooltipHost } from '../../ui/charts/ChartTooltipHost';

export async function mountDerivedMonthPlot({
  load,
  category,
  window,
}: ComponentProps<typeof HealthRecordsMonthChartPanel>) {
  const view = await render(
    <ChartTooltipHost>
      <HealthRecordsMonthChartPanel
        load={load}
        category={category}
        window={window}
      />
    </ChartTooltipHost>,
  );
  await fireEvent(view.getByTestId('health-record-month-chart'), 'layout', {
    nativeEvent: { layout: { width: 330, height: 200, x: 0, y: 0 } },
  });
  return view.findByTestId(`health-record-chart-values-${category}-plot`);
}
