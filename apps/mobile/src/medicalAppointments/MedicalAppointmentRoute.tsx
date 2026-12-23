import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import type { ReactNode } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { StyleSheet, View } from 'react-native';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { appColors } from '../layout/appColors';
import type { AppointmentRepository } from '@orot/storage';
import type { SelectedAiResolverOptions } from '../aiFeatures/integration/provider';
import type { CalendarBridge } from '../calendar/types';
import type { ClassificationCalendarSync } from './medicalAppointmentClassificationScreenProps';
import { t } from '../i18n';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import {
  NavigationPinnedRouteHeading,
  useNavigationRegisteredRouteHeading,
} from '../navigation/NavigationRegisteredRouteHeading';
import type { NavigationLeaveState } from '../navigation';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import AppointmentsScreen from '../appointments/AppointmentsScreen';
import MedicalAppointmentClassificationScreen from './MedicalAppointmentClassificationScreen';
import { useCalendarClassificationModel } from './useCalendarClassificationModel';
import { useMedicalAppointmentRepository } from './useMedicalAppointmentRepository';
import { medicalAppointmentCopy as copy } from './copy.ko';
import { appSpacing } from '../layout/appSpacing';
interface MedicalAppointmentRouteProps {
  readonly bridge: CalendarBridge;
  readonly calendarSync: ClassificationCalendarSync;
  readonly manual: boolean;
  readonly onOpenCalendarSettings: () => void;
  readonly onOpenProviderSelection?: () => void;
  readonly loadAppointments: () => Promise<AppointmentRepository>;
  readonly selectedAiResolverOptions?: SelectedAiResolverOptions;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hostedStatus: { paddingTop: 0 },
  status: {
    flexGrow: 1,
    // Loading and recoverable errors follow the same top-aligned route shell as the working screen.
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    backgroundColor: appColors.background,
    gap: appSpacing.lg,
    // Boot titles start at the shared Settings page gutter.
    ...pageHeadingStyles.inset,
    paddingBottom: appSpacing.xxl,
  },
});

/** Boots local appointments and selected AI independently; classification never depends on a manual-entry fallback. */
export default function MedicalAppointmentRoute({
  bridge,
  calendarSync,
  manual,
  onOpenCalendarSettings,
  onOpenProviderSelection,
  loadAppointments,
  selectedAiResolverOptions,
}: MedicalAppointmentRouteProps) {
  const focused = useIsFocused();
  const { repository, repositoryLoadError, retryRepository } =
    useMedicalAppointmentRepository(loadAppointments, focused);
  const { selectedAi, providerChecking } = useCalendarClassificationModel(
    focused,
    manual,
    selectedAiResolverOptions,
  );

  const retryLabel = t('appointments.retry');
  const hasDock = useNavigationRouteActions(
    repositoryLoadError
      ? [
          {
            id: 'retry-medical-appointments',
            label: retryLabel,
            accessibilityLabel: retryLabel,
            testID: 'medical-appointments-retry',
            systemImageName: 'arrow.clockwise',
            onPress: retryRepository,
          },
        ]
      : [],
  );
  if (repositoryLoadError) {
    return (
      <MedicalAppointmentStatus
        manual={manual}
        lendHeading={hasDock}
        heading={
          <PageHeading testID="medical-appointments-title">
            {copy.title}
          </PageHeading>
        }
      >
        <ClassificationLeaveState />
        <Text accessibilityRole="alert">{t('appointments.openError')}</Text>
        {!hasDock ? (
          <Button
            onPress={retryRepository}
            testID="medical-appointments-retry"
            title={t('appointments.retry')}
          />
        ) : null}
      </MedicalAppointmentStatus>
    );
  }

  if (!repository) {
    return (
      <MedicalAppointmentStatus manual={manual}>
        <ClassificationLeaveState />
        <PageHeading testID="medical-appointments-title">
          {copy.title}
        </PageHeading>
        <Text>{t('appointments.opening')}</Text>
      </MedicalAppointmentStatus>
    );
  }

  if (manual) {
    return <AppointmentsScreen repository={repository} />;
  }

  if (!selectedAi) {
    return (
      <MedicalAppointmentStatus manual={manual}>
        <>
          <ClassificationLeaveState />
          <PageHeading testID="medical-appointments-title">
            {copy.title}
          </PageHeading>
          <Text>{copy.providerResolving}</Text>
        </>
      </MedicalAppointmentStatus>
    );
  }

  const resolvedAi = selectedAi.status === 'ready' ? selectedAi : null;
  return (
    <>
      <ClassificationLeaveState />
      <MedicalAppointmentClassificationScreen
        bridge={bridge}
        calendarSync={calendarSync}
        repository={repository}
        selectedProvider={resolvedAi?.option ?? null}
        recipient={resolvedAi?.recipient ?? null}
        executionAllowed={focused && !providerChecking}
        selectedProviderUnavailable={selectedAi.status === 'unavailable'}
        onOpenCalendarSettings={onOpenCalendarSettings}
        onOpenProviderSelection={onOpenProviderSelection}
      />
    </>
  );
}

/** Keeps both appointment routes' boot states inside one native region until their screen is ready. */
function MedicalAppointmentStatus({
  manual,
  children,
  heading,
  lendHeading = false,
}: {
  readonly manual: boolean;
  readonly children: ReactNode;
  readonly heading?: ReactNode;
  readonly lendHeading?: boolean;
}) {
  const inset = useNavigationContentInset();
  const status = (
    <MedicalAppointmentStatusBody
      manual={manual}
      heading={heading}
      lendHeading={lendHeading}
    >
      {children}
    </MedicalAppointmentStatusBody>
  );
  // Boot/failure states respect the same no-scroll classification surface; legacy editing retains its form scroller.
  if (!manual)
    return (
      <View style={[styles.fill, inset]}>
        <AdaptiveColumns
          primary={status}
          routeKey="medical"
          testID="medical-appointment-status-columns"
        />
      </View>
    );
  return (
    <NavigationRouteScrollView>
      <AdaptiveColumns
        primary={status}
        routeKey={manual ? 'medical-manual' : 'medical'}
        testID="medical-appointment-status-columns"
      />
    </NavigationRouteScrollView>
  );
}

/** Own the natural status title in the current actual pinned or scrolled surface. */
function MedicalAppointmentStatusBody({
  manual,
  heading,
  lendHeading,
  children,
}: {
  readonly manual: boolean;
  readonly heading?: ReactNode;
  readonly lendHeading: boolean;
  readonly children: ReactNode;
}) {
  const hosted = useNavigationRegisteredRouteHeading(heading, {
    enabled: Boolean(manual && lendHeading && heading),
    gap: appSpacing.lg,
  });
  return (
    <View style={[styles.status, hosted && styles.hostedStatus]}>
      {hosted ? null : !manual && lendHeading ? (
        <NavigationPinnedRouteHeading
          topGutter={pageHeadingStyles.inset.paddingTop}
        >
          {heading}
        </NavigationPinnedRouteHeading>
      ) : (
        heading
      )}
      {children}
    </View>
  );
}

/** Only the active classification route registers a clean exit; the manual editor owns its own guard. */
function ClassificationLeaveState() {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  } satisfies NavigationLeaveState);
  return null;
}
