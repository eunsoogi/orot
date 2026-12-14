import { t } from '../../i18n';
import { OverviewArtifactRetry } from './OverviewArtifactRetry';
import { useContext, type ComponentProps, type ReactNode } from 'react';
import { SavedTemplateTextSurface } from '../../layout/SavedTemplateTextSurface';
import { OverviewReportDetailContext } from './OverviewReportNavigation';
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

function renderReadingSections(sections: ReactNode) {
  return <SavedTemplateTextSurface>{sections}</SavedTemplateTextSurface>;
}

/** The saved summary card and its saved document notices below it. A
 * display-only preview shows chips only when they are inert. At a Glance never
 * shows the look-up period: the startup preview, live widget, and re-read all
 * render through here, so the line is omitted (not blanked) in one place. */
export function OverviewSummaryArtifact({
  summary,
  previous,
  unrecoverable,
  retryLatest,
  documentNotices,
  displayOnly,
  testID,
}: {
  readonly previous?: boolean;
  readonly unrecoverable?: boolean;
  readonly retryLatest?: () => void;
  readonly summary: Omit<
    ComponentProps<typeof HealthSummaryCard>,
    'presentation' | 'testIDPrefix'
  >;
  readonly documentNotices?: readonly string[];
  readonly displayOnly?: boolean;
  readonly testID: string;
}) {
  const dedicated = useContext(OverviewReportDetailContext);
  const saved = summary.result.analysis.savedSummary?.status === 'saved';
  return (
    <>
      {previous ? (
        <>
          <AppText accessibilityRole="alert" style={styles.caption}>
            {t(
              (displayOnly && !unrecoverable) || retryLatest
                ? 'overview.widget.summary.previous'
                : 'overview.widget.summary.olderOnly',
            )}
          </AppText>
          <OverviewArtifactRetry
            recoveryPanel={!dedicated}
            compact={dedicated}
            testID={testID}
            onRetry={displayOnly ? undefined : retryLatest}
          />
        </>
      ) : null}
      <HealthSummaryCard
        {...summary}
        showCitations={!displayOnly || summary.controlsDisabled}
        renderSavedSections={
          dedicated && saved
            ? renderReadingSections
            : summary.renderSavedSections
        }
        presentation="reader"
        savedReader={dedicated && saved}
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
