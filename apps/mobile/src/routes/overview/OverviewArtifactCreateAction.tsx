import { useContext } from 'react';
import { OverviewReportDetailContext } from './OverviewReportNavigation';
import type { ReactElement, ReactNode } from 'react';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { ReportActionButton } from '../../layout/ReportActionButton';
import { AppText } from '../../layout/AppText';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import {
  overviewWidgetBlockedCopy,
  overviewWidgetRecoveryCopy,
  type OverviewWidgetBlockedState,
} from './overviewWidgetBlocked';

/** A widget's one create action. A disabled action is never unexplained:
 * its reason follows it (and is the button's hint, so VoiceOver reads it on
 * the button), with the conversation's own recovery when one exists. The
 * reason keeps the regular secondary color, not the disabled dimming. */
export function OverviewArtifactCreateAction({
  testID,
  title,
  disabled,
  busy,
  blocked,
  onPress,
  blockedTestID = `${testID}-blocked`,
  recoverTestID = `${testID}-recover`,
  reasonShownAbove,
  capsule = false,
  recoveryPanel,
  wrapAction,
}: {
  readonly capsule?: boolean;
  readonly recoveryPanel?: boolean;
  readonly wrapAction?: (action: ReactElement) => ReactNode;
  /** The owner already states the reason as the widget's status line. */
  readonly reasonShownAbove?: boolean;
  readonly testID: string;
  readonly blockedTestID?: string;
  readonly recoverTestID?: string;
  readonly title: string;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly blocked?: OverviewWidgetBlockedState;
  readonly onPress: () => void;
}) {
  const reportDetail = useContext(OverviewReportDetailContext);
  const reason = disabled && !busy ? blocked?.reason : undefined;
  const why = reason ? t(overviewWidgetBlockedCopy[reason]) : undefined;
  const recovery = reason ? overviewWidgetRecoveryCopy[reason] : undefined;
  const action =
    capsule || reportDetail ? (
      <ReportActionButton
        stretch={recoveryPanel}
        outlined={recoveryPanel}
        testID={testID}
        label={
          reportDetail
            ? t(busy ? 'overview.analysis.busy' : 'overview.analysis.create')
            : title
        }
        disabled={disabled}
        busy={busy}
        accessibilityHint={why}
        onPress={onPress}
      />
    ) : (
      <AppButton
        testID={testID}
        title={title}
        variant="secondary"
        disabled={disabled}
        busy={busy}
        accessibilityHint={why}
        onPress={onPress}
      />
    );
  return (
    <>
      {wrapAction ? wrapAction(action) : action}
      {why && !reasonShownAbove ? (
        <AppText style={styles.caption} testID={blockedTestID}>
          {why}
        </AppText>
      ) : null}
      {recovery && blocked?.recover ? (
        <AppButton
          testID={recoverTestID}
          title={t(recovery)}
          variant="secondary"
          onPress={blocked.recover}
        />
      ) : null}
    </>
  );
}
