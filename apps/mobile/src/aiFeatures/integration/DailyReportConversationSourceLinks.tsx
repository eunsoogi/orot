import {
  createContext,
  useContext,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { AppointmentPreparationSnapshotSurface } from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import {
  DailyReportCitationControl,
  DailyReportCitationStrip,
} from './DailyReportCitationControl';
import type { DailyReportSourceLinks } from './DailyReportSourceLinks';
import { DailyReportSourceGroups } from './DailyReportSourceGroups';
import {
  PersonalSourceSheet,
  PersonalSourceSheetStatus,
} from './PersonalSourceSheet';
import { useDailyReportConversationSourcePanel } from './useDailyReportConversationSourcePanel';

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
  const [otherExpanded, setOtherExpanded] = useState(false);
  return (
    <ScrollView contentContainerStyle={styles.sourceList}>
      <DailyReportSourceGroups
        sources={panel.groups}
        expanded={expanded}
        setExpanded={setExpanded}
        otherExpanded={otherExpanded}
        setOtherExpanded={setOtherExpanded}
        onSelect={onSelect}
        busy={false}
        controlsDisabled={panel.blocked}
        expandWhenBlocked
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
  const [coverage, setCoverage] = useState<number>();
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
          <AppointmentPreparationSnapshotSurface
            style={styles.protectedContent}
            onLocalized={generation => {
              dismiss();
              setCoverage(generation);
            }}
            presentationGeneration={coverage}
          >
            {testStatus}
            {panel.state === 'available' ? (
              <VerifiedSourceGroups
                panel={panel}
                onSelect={select}
                testIDPrefix={testIDPrefix}
              />
            ) : (
              <PersonalSourceSheetStatus
                unavailable={panel.state === 'unavailable'}
                onLayout={panel.slot.presented}
              />
            )}
          </AppointmentPreparationSnapshotSurface>
        </PersonalSourceSheet>
      ) : null}
    </>
  );
}
const styles = StyleSheet.create({
  protectedContent: { flex: 1 },
  sourceList: { alignItems: 'flex-start', gap: 8, paddingBottom: 48 },
});
