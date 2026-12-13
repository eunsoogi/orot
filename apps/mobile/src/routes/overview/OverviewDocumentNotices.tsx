import { t } from '../../i18n';
import { OverviewArtifactRetry } from './OverviewArtifactRetry';
import type { ComponentProps } from 'react';
import { AppText } from '../../layout/AppText';
import { HealthSummaryCard } from '../../ragConversation/HealthSummaryCard';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';

/** Lines below a saved result naming current imported documents it does not
 * reflect, with the reason. Shown only with a saved result. */
export function OverviewDocumentNotices({
  notices,
  testID,
}: {
  readonly notices?: readonly string[];
  readonly testID: string;
}) {
  return notices?.map((notice, index) => (
    <AppText key={notice} style={styles.caption} testID={`${testID}-${index}`}>
      {notice}
    </AppText>
  ));
}

/** The saved summary card and its saved document notices below it. A
 * display-only preview shows chips only when they are inert. At a Glance never
 * shows the look-up period: the startup preview, live widget, and re-read all
 * render through here, so the line is omitted (not blanked) in one place. */
export function OverviewSummaryArtifact({
  summary,
  retryLatest,
  documentNotices,
  displayOnly,
  testID,
}: {
  readonly retryLatest?: () => void;
  readonly summary: Omit<
    ComponentProps<typeof HealthSummaryCard>,
    'presentation' | 'testIDPrefix'
  >;
  readonly documentNotices?: readonly string[];
  readonly displayOnly?: boolean;
  readonly testID: string;
}) {
  return (
    <>
      {retryLatest && !displayOnly ? (
        <>
          <AppText accessibilityRole="alert" style={styles.caption}>
            {t('overview.widget.summary.previous')}
          </AppText>
          <OverviewArtifactRetry
            recoveryPanel
            testID={testID}
            onRetry={retryLatest}
          />
        </>
      ) : null}
      <HealthSummaryCard
        {...summary}
        showCitations={!displayOnly || summary.controlsDisabled}
        presentation="reader"
        showPeriod={false}
        testIDPrefix={testID}
      />
      <OverviewDocumentNotices
        notices={documentNotices}
        testID={`${testID}-document-notice`}
      />
    </>
  );
}
