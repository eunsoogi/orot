import type { TranslationKey } from '../../i18n';
import type { OverviewArtifactIntent } from './OverviewArtifactWidget';

type WidgetCopy = Record<
  'empty' | 'loading' | 'error' | 'create',
  TranslationKey
>;

/** Every report widget names its own saved artifact in each state. */
export const overviewArtifactCopy: Record<OverviewArtifactIntent, WidgetCopy> =
  {
    'visit-questions': {
      empty: 'overview.widget.visit.empty',
      loading: 'overview.widget.visit.loading',
      error: 'overview.widget.visit.error',
      create: 'overview.widget.visit.create',
    },
    'daily-report': {
      empty: 'overview.widget.daily.empty',
      loading: 'overview.widget.daily.loading',
      error: 'overview.widget.daily.error',
      create: 'overview.widget.daily.create',
    },
    possibilities: {
      empty: 'overview.widget.possibility.empty',
      loading: 'overview.widget.possibility.loading',
      error: 'overview.widget.possibility.error',
      create: 'overview.widget.possibility.create',
    },
    'health-summary': {
      empty: 'overview.widget.summary.empty',
      loading: 'overview.widget.summary.loading',
      error: 'overview.widget.summary.error',
      create: 'overview.widget.summary.create',
    },
  };
