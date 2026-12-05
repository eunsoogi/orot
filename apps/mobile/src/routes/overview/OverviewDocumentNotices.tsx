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
 * display-only preview shows chips only when they are inert. */
export function OverviewSummaryArtifact({
  summary,
  documentNotices,
  displayOnly,
  testID,
}: {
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
      <HealthSummaryCard
        {...summary}
        showCitations={!displayOnly || summary.controlsDisabled}
        presentation="reader"
        testIDPrefix={testID}
      />
      <OverviewDocumentNotices
        notices={documentNotices}
        testID={`${testID}-document-notice`}
      />
    </>
  );
}
