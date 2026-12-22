import { t } from '../../i18n';
import { AnalysisLauncher } from './OverviewReportNavigation';

/** Health Record Summary was removed. Its At a Glance slot keeps the
 * `health-summary` route kind but opens Health Pattern Finder, which reads no
 * saved summary and commits no startup report receipt. */
export function OverviewHealthPatternLauncher({
  onOpen,
}: {
  readonly onOpen: () => void;
}) {
  return (
    <AnalysisLauncher
      kind="health-summary"
      title={t('healthPatterns.title')}
      supporting={t('overview.analysis.open')}
      onOpen={onOpen}
    />
  );
}
