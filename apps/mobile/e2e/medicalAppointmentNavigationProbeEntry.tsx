// LangGraph reads ReadableStream during module initialization on Hermes.
import '../src/agent/polyfills';
import 'react-native-get-random-values';
import { AppRegistry, NativeModules } from 'react-native';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import type { AppointmentRepository } from '@orot/storage';
import type { Appointment } from '@orot/domain';
import {
  cancelAppointment,
  createAppointment,
  updateAppointment,
} from '@orot/domain';
import App from '../App';
import { RetainedAppointmentRouteFixture } from '../test-support/RetainedAppointmentRouteFixture';
import { name as appName } from '../app.json';
import type { CalendarBridge, CalendarEvent } from '../src/calendar/types';
import { createAppleSelectionOption } from '../src/providers/selection/options';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import type { ProviderSelectionStore } from '../src/providers/selection/types';
import type { SelectedAiResolverOptions } from '../src/aiFeatures/integration/provider';
import { homeAppointmentTimingFixture } from './homeAppointmentTimingFixture';
import { homeConversationVisitFixture } from './homeConversationVisitFixture';
import { overviewRecordings, seedOverviewHealth } from './overviewFixture';

const settingsManager = NativeModules?.SettingsManager;
const launchSettings =
  settingsManager?.settings ?? settingsManager?.getConstants?.().settings ?? {};
// Capture the fixture origin once, so Home refreshes do not postpone its end boundary.
const fixtureNow = Date.now();
const conversationVisits = homeConversationVisitFixture(
  launchSettings.OROT_HOME_CONVERSATION_VISIT,
  fixtureNow,
);
const homeAppointments = conversationVisits.length
  ? conversationVisits
  : homeAppointmentTimingFixture(
      launchSettings.OROT_HOME_APPOINTMENT_TIMING,
      fixtureNow,
    );

// Give the real App route a long deterministic list without HealthKit seeding
// or relying on manual form timing. This flag is read only in this probe entry.
const edgeScrollAppointments: Appointment[] =
  launchSettings.OROT_TEST_APPOINTMENT_EDGE_SCROLL === 'YES'
    ? Array.from({ length: 16 }, (_, index) => ({
        id: `synthetic-edge-appointment-${index}`,
        clinicLabel: `합성 예약 ${index + 1}`,
        status: 'scheduled',
        effectiveAt: new Date(
          fixtureNow + (index + 1) * 86_400_000,
        ).toISOString(),
        recordedAt: new Date(fixtureNow).toISOString(),
        ingestedAt: new Date(fixtureNow).toISOString(),
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      }))
    : [];
const appointmentRepository = createNavigationProbeRepository(
  edgeScrollAppointments.length ? edgeScrollAppointments : homeAppointments,
);

// Fail the first isolated read so XCTest can use the real Schedule retry.
let failNextAppointmentOpen =
  launchSettings.OROT_HOME_APPOINTMENT_TIMING === 'retry-empty';
async function openAppointmentRepository() {
  if (failNextAppointmentOpen) {
    failNextAppointmentOpen = false;
    throw new Error('Synthetic appointment storage open failed.');
  }
  return appointmentRepository;
}

type ManualAppointmentInput = Parameters<AppointmentRepository['create']>[0];

const selectedOption = createAppleSelectionOption('available', 4096);
const selectionStore: ProviderSelectionStore = {
  load: async () => ({
    providerId: selectedOption.provider.id,
    modelId: selectedOption.modelId,
  }),
  save: async () => undefined,
  clear: async () => undefined,
};
const selectedAi: SelectedAiResolverOptions = {
  selectionStore,
  loadAppleOption: async () => selectedOption,
};
const aiFeatureServiceDependencies: AiFeatureServiceDependencies = {
  selectedAi,
};
/** Uses isolated session memory so manual-entry tests never open persisted user storage. */
function createNavigationProbeRepository(
  initialAppointments: readonly Appointment[],
): AppointmentRepository {
  const appointments = new Map(
    initialAppointments.map(appointment => [appointment.id, appointment]),
  );
  let sequence = 0;
  const requireAppointment = (id: string) => {
    const appointment = appointments.get(id);
    if (!appointment) throw new Error('Synthetic appointment not found.');
    return appointment;
  };
  const saveNewManualAppointment = (input: ManualAppointmentInput) => {
    const now = new Date().toISOString();
    const appointment = createAppointment({
      ...input,
      id: `synthetic-manual-appointment-${++sequence}`,
      recordedAt: now,
      ingestedAt: now,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
    appointments.set(appointment.id, appointment);
    return appointment;
  };

  return {
    list: async () => [...appointments.values()],
    create: async input => saveNewManualAppointment(input),
    // Classification remains failure-only in this navigation fixture.
    confirmCalendarEvent: async () => {
      throw new Error('This navigation probe does not save calendar events.');
    },
    reconfirmCalendarEvent: async () => {
      throw new Error(
        'This navigation probe does not reconfirm calendar events.',
      );
    },
    update: async (id, changes) => {
      const updated = updateAppointment(
        requireAppointment(id),
        changes,
        new Date().toISOString(),
      );
      appointments.set(id, updated);
      return updated;
    },
    cancel: async id => {
      const cancelled = cancelAppointment(
        requireAppointment(id),
        new Date().toISOString(),
      );
      appointments.set(id, cancelled);
      return cancelled;
    },
  };
}
const event: CalendarEvent = {
  calendarEventIdentifier: 'synthetic-medical-appointment-navigation',
  effectiveAt: '2035-06-02T00:00:00.000Z',
  endsAt: '2035-06-02T01:00:00.000Z',
  calendarEventSnapshot: {
    title: '합성 진료 예약',
    timeZoneIdentifier: 'Asia/Seoul',
    isAllDay: false,
    occurrenceDate: null,
    isDetached: false,
    recurrenceRules: [],
  },
};
const calendarBridge: CalendarBridge = {
  requestAccessAndListUpcomingEvents: async () => ({
    access: 'fullAccess',
    events: [event],
  }),
  findEvent: async () => ({ access: 'fullAccess', event }),
  addEventStoreListener: () => ({ remove: () => undefined }),
};

/** Keeps App navigation deterministic; the test does not request Calendar access or run inference. */
function MedicalAppointmentNavigationProbeEntry() {
  const [seedState, setSeedState] = useState<'loading' | 'ready' | 'failed'>(
    homeAppointments.length ? 'loading' : 'ready',
  );
  useEffect(() => {
    if (!homeAppointments.length) return;
    let active = true;
    import('../src/storage/secureDatabase')
      .then(storage => storage.openLocalStorage())
      .then(records => seedOverviewHealth(records, new Date()))
      .then(() => {
        if (active) setSeedState('ready');
      })
      .catch(() => {
        if (active) setSeedState('failed');
      });
    return () => {
      active = false;
    };
  }, []);
  // Test-only direct entry preserves legacy edit/guard coverage after removal of its public classification action.
  if (launchSettings.OROT_TEST_RETAINED_APPOINTMENT_ROUTE === 'YES')
    return (
      <RetainedAppointmentRouteFixture repository={appointmentRepository} />
    );
  if (seedState !== 'ready')
    return <Text testID="home-fixture-seed-state">{seedState}</Text>;
  return (
    <App
      aiFeatureServiceDependencies={aiFeatureServiceDependencies}
      calendarBridge={calendarBridge}
      loadAppointments={openAppointmentRepository}
      loadRecordings={
        homeAppointments.length ? async () => overviewRecordings : undefined
      }
    />
  );
}

AppRegistry.registerComponent(
  appName,
  () => MedicalAppointmentNavigationProbeEntry,
);
