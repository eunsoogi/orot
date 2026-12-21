import type { GeneratedReportDetail } from '../../generatedReports/types';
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

/** Only Disease Possibility has a startup preview. Health Record Summary was
 * removed, so startup reads no saved summary. */
export type StartupOverviewReports = Readonly<{
  possibility: StartupReportState<GeneratedReportDetail>;
  current: () => boolean;
  confirm: () => Promise<boolean>;
  retire: () => void;
  handoff?: StartupReportHandoff;
}>;

/** Settled widgets shown before a sibling finishes, only while current(). */
export type StartupOverviewReportProgress = Partial<
  Pick<StartupOverviewReports, 'possibility'>
> &
  Pick<StartupOverviewReports, 'current'>;
