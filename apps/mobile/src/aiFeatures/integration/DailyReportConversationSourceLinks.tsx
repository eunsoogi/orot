import {
  createContext,
  useContext,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import {
  DailyReportCitationControl,
  DailyReportCitationStrip,
} from './DailyReportCitationControl';
import type { DailyReportSourceLinks } from './DailyReportSourceLinks';
import { DailyReportSourceGroups } from './DailyReportSourceGroups';
import { PersonalSourceSheet } from './PersonalSourceSheet';
import { PersonalSourceSheetStatus } from './PersonalSourceSheetStatus';
import { useDailyReportConversationSourcePanel } from './useDailyReportConversationSourcePanel';
import { appSpacing } from '../../layout/appSpacing';
import { usePersonalSourceHeading } from './PersonalSourceHeading';
import { usePersonalSourceMeasuredScroll } from './PersonalSourceModalMeasurement';

type Props = Omit<ComponentProps<typeof DailyReportSourceLinks>, 'transcript'>;

// The synthetic fixture publishes readiness inside the native modal's accessibility scope.
export const DailyReportSourceSheetTestStatus = createContext<ReactNode>(null);

function VerifiedSourceGroups({
  panel,
  onSelect,
  testIDPrefix,
}: {
  panel: NonNullable<
    ReturnType<typeof useDailyReportConversationSourcePanel>['panel']
  >;
  onSelect: (index: number) => void;
  testIDPrefix?: string;
}) {
  const [expanded, setExpanded] = useState<number>();
  const heading = usePersonalSourceHeading(true);
  const measure = usePersonalSourceMeasuredScroll(true);
  const [otherExpanded, setOtherExpanded] = useState(false);
  return (
    <ScrollView
      ref={measure?.ref}
      onLayout={measure?.layout}
      onContentSizeChange={measure?.layout}
      onScroll={measure?.scroll}
      bounces={measure ? false : undefined}
      contentContainerStyle={styles.sourceList}
    >
      {heading}
      <DailyReportSourceGroups
        sources={panel.groups}
        expanded={expanded}
        setExpanded={setExpanded}
        otherExpanded={otherExpanded}
        setOtherExpanded={setOtherExpanded}
        onSelect={onSelect}
        busy={false}
        transcript
        testIDPrefix={testIDPrefix}
      />
    </ScrollView>
  );
}

/** The button mounts a content-free sheet. Its grouped links appear only after local reproof. */
export function DailyReportConversationSourceLinks({
  testIDPrefix,
  ...input
}: Props) {
  const {
    panel,
    handoffUnavailable,
    start,
    select,
    dismiss,
    dismissed,
    disabled,
  } = useDailyReportConversationSourcePanel(input);
  const testStatus = useContext(DailyReportSourceSheetTestStatus);
  return (
    <>
      <DailyReportCitationStrip
        transcript
        testID={testIDPrefix ? `${testIDPrefix}-citation-strip` : undefined}
      >
        <DailyReportCitationControl
          testID={testIDPrefix ? `${testIDPrefix}-sources` : undefined}
          title={t('dailyReport.sources')}
          transcript
          initial
          disabled={disabled}
          onPress={start}
        />
      </DailyReportCitationStrip>
      {handoffUnavailable ? (
        <AppText accessibilityRole="alert">
          {t('dailyReport.sourceError')}
        </AppText>
      ) : null}
      {panel ? (
        <PersonalSourceSheet
          key={panel.slot.key}
          visible={panel.state !== 'closing'}
          close={dismiss}
          onDismiss={() => dismissed(panel.slot)}
          testID="conversation-daily-report-source-sheet"
        >
          <View style={styles.protectedContent}>
            {testStatus}
            {panel.state === 'available' ? (
              <VerifiedSourceGroups
                panel={panel}
                onSelect={select}
                testIDPrefix={testIDPrefix}
              />
            ) : (
              <PersonalSourceSheetStatus
                ownsModalStatus
                unavailable={panel.state === 'unavailable'}
                onLayout={panel.slot.presented}
              />
            )}
          </View>
        </PersonalSourceSheet>
      ) : null}
    </>
  );
}
const styles = StyleSheet.create({
  protectedContent: { flex: 1 },
  sourceList: {
    alignItems: 'flex-start',
    gap: appSpacing.sm,
    paddingBottom: appSpacing.xxxl + appSpacing.lg,
  },
});
