import { appColorPalettes } from '../../../layout/appColors';
import { chartPrimaryColor } from '../chartPrimaryColor';
import type { ChartData } from '../types';

const coverage: ChartData['coverage'] = {
  requested: 'week',
  displayed: 'empty',
  status: 'empty',
};

test.each(['light', 'dark'] as const)(
  'Overview uses blue steps and teal mass without recoloring Records (%s)',
  scheme => {
    const palette = appColorPalettes[scheme];
    const pick = (
      metric: ChartData['metric'],
      presentation?: ChartData['presentation'],
    ) =>
      chartPrimaryColor(
        { metric, coverage, presentation, series: [] },
        palette,
        scheme,
      );
    expect(pick('steps', 'overview-health-trend')).toBe(palette.primaryText);
    expect(pick('steps')).toBe(palette.green);
    expect(pick('bodyMass', 'overview-health-trend')).toBe(
      scheme === 'light' ? '#117970' : '#8ed9cb',
    );
    expect(pick('bodyMass')).toBe(palette.primaryText);
    expect(pick('workouts', 'overview-health-trend')).toBe(palette.green);
  },
);
