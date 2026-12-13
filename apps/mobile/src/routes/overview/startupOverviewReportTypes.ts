import type { GeneratedReportDetail } from '../../generatedReports/types';
import type { HealthSummaryResult } from '../../ragConversation/healthSummary';
import type { StartupReportHandoff } from './startupReportHandoff';

export type StartupReportState<T> =
  | {
      readonly status: 'ready';
      readonly result: T;
      readonly previous?: boolean;
      readonly unrecoverable?: boolean;
    }
  | {
      readonly status: 'verified-empty' | 'unavailable';
      readonly message?: import('../../i18n').TranslationKey;
    };

export type StartupOverviewReports = Readonly<{
  summary: StartupReportState<HealthSummaryResult>;
  possibility: StartupReportState<GeneratedReportDetail>;
  current: () => boolean;
  confirm: () => Promise<boolean>;
  retire: () => void;
  handoff?: StartupReportHandoff;
}>;

/** Settled widgets shown before a sibling finishes, only while current(). */
export type StartupOverviewReportProgress = Partial<
  Pick<StartupOverviewReports, 'summary' | 'possibility'>
> &
  Pick<StartupOverviewReports, 'current'>;
