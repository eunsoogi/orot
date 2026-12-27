import { useEffect, useState } from 'react';
import {
  AppRegistry,
  NativeModules,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import App from '../App';
import { name as appName } from '../app.json';
import { createAppleSelectionOption } from '../src/providers/selection/options';
import { providerSelectionStore } from '../src/providers/selection/keychainSelectionStore';
import { inheritConversationReadOperation } from '../src/aiFeatures/integration/conversationReadOperation';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { todayIdentity } from '../src/aiFeatures/integration/dailyReportTodayIdentity';
import { defaultReminderAppointmentLoader } from '../src/appointmentReminders/appointmentReminderDefaultLoader';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import {
  createDailyReminderHistoryTrace,
  type DailyReminderHistoryTrace,
} from './dailyReminderHistoryTrace';

/** Give the normal Overview loader an exact synthetic appointment on both launches. */
async function prepareVisit() {
  const repository = await defaultReminderAppointmentLoader();
  const clinicLabel = 'Synthetic reminder visit';
  const existing = (await repository.list()).find(
    value =>
      value.clinicLabel === clinicLabel &&
      Date.parse(value.effectiveAt) > Date.now(),
  );
  const visit =
    existing ??
    (await repository.create({
      clinicLabel,
      effectiveAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    }));
  return {
    id: visit.id,
    loadAppointments: async () => ({
      ...repository,
      list: async () =>
        (await repository.list()).filter(row => row.id === visit.id),
    }),
  };
}

/** Preserve the real notification, selection and protected History boundaries. */
async function prepare(
  failHistory: boolean,
  observe: (snapshot: DailyReminderHistoryTrace) => void,
  publishRelease: (release?: () => void) => void,
) {
  const launchAt = Date.now();
  const mock = NativeModules.OrotAppleModelMock;
  if (!mock)
    throw new Error('Reminder retry requires a Simulator test product.');
  await mock.configure({ status: 'available' });
  const option = createAppleSelectionOption('available', 4096);
  const model = { providerId: option.provider.id, modelId: option.modelId };
  await providerSelectionStore.save(model);
  const visit = await prepareVisit();
  const data = await openAiFeatureLocalData();
  const storage = await data.openConversationArtifactStorage?.();
  if (!storage) throw new Error('Protected fixture storage is unavailable.');
  const owner = await storage.continuousSession(
    model,
    'synthetic-daily-reminder-history',
    '2023-11-15T12:00:00.000Z',
    new AbortController().signal,
  );
  const trace = createDailyReminderHistoryTrace(
    {
      visitOwner: visit.id,
      historyOwner: { id: owner.id, version: owner.version },
    },
    launchAt,
    observe,
  );
  let blocked = failHistory;
  let firstPageRejected = false;
  let proofHeld = false;
  const owned = (id?: string, version?: number) =>
    id === owner.id && version === owner.version;
  const scoped = {
    ...data,
    openConversationArtifactStorage: async () => ({
      ...storage,
      async readSessionPresentationMany(
        ...args: Parameters<typeof storage.readSessionPresentationMany>
      ) {
        if (owned(args[0], args[1]) && blocked) {
          firstPageRejected = true;
          trace.historyFailure();
          throw new Error('Synthetic protected first-page rejection.');
        }
        const page = await storage.readSessionPresentationMany(...args);
        if (owned(args[0], args[1])) trace.historyRead();
        return page;
      },
      async validateWarmLease(
        ...args: Parameters<typeof storage.validateWarmLease>
      ) {
        const [, lease, signal] = args;
        if (owned(lease.id, lease.version) && blocked && firstPageRejected) {
          if (signal.aborted || proofHeld) return false;
          proofHeld = true;
          // Release only when XCTest has observed the real Retry progress.
          // Cancellation settles this waiter without removing the fault.
          await new Promise<void>(resolve => {
            const finish = () => {
              signal.removeEventListener('abort', finish);
              proofHeld = false;
              publishRelease();
              resolve();
            };
            signal.addEventListener('abort', finish, { once: true });
            publishRelease(() => {
              blocked = false;
              trace.retryRelease();
              finish();
            });
          });
          if (signal.aborted) return false;
        }
        return storage.validateWarmLease(...args);
      },
    }),
  };
  inheritConversationReadOperation(data, scoped);
  const dependencies: AiFeatureServiceDependencies = {
    loadLocalData: async () => scoped,
    conversationFixture: services => ({
      async sendRagMessage(_question, _history, signal, observer, context) {
        trace.send(
          !signal?.aborted &&
            context?.intent === 'daily-report' &&
            context.directDailyReportRequest !== true &&
            context.reportRequest !== undefined &&
            context.reportRequest.key === todayIdentity()?.key &&
            observer?.inputOrigin === 'shortcut' &&
            owned(
              observer.retentionSession?.id,
              observer.retentionSession?.version,
            ),
        );
        // End the turn at the sender boundary, before any model or generator.
        return { status: 'no_evidence' };
      },
      async loadSavedVisitQuestions(appointmentId) {
        const settle = trace.beginVisit(appointmentId);
        try {
          return await services.loadSavedVisitQuestions(appointmentId);
        } finally {
          settle?.();
        }
      },
    }),
  };
  return { dependencies, loadAppointments: visit.loadAppointments };
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  controls: { position: 'absolute', top: 56, right: 12 },
  observation: { fontSize: 10 },
  release: {
    backgroundColor: 'white',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});

function DailyReminderHistoryFixture({
  failHistory,
}: {
  failHistory: boolean;
}) {
  const [fixture, setFixture] = useState<Awaited<ReturnType<typeof prepare>>>();
  const [failed, setFailed] = useState(false);
  const [trace, setTrace] = useState<DailyReminderHistoryTrace>();
  const [release, setRelease] = useState<() => void>();
  useEffect(() => {
    let active = true;
    prepare(
      failHistory,
      snapshot => {
        if (active) setTrace(snapshot);
      },
      next => {
        if (active) setRelease(() => next);
      },
    ).then(
      value => {
        if (active) setFixture(value);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [failHistory]);
  if (!fixture)
    return (
      <Text testID="daily-reminder-history-fixture">
        {failed ? 'failed' : 'preparing'}
      </Text>
    );
  return (
    <View style={styles.root}>
      <App
        aiFeatureServiceDependencies={fixture.dependencies}
        loadAppointments={fixture.loadAppointments}
      />
      <View pointerEvents="box-none" style={styles.controls}>
        <Text
          testID="daily-reminder-history-observation"
          pointerEvents="none"
          accessibilityLabel={JSON.stringify(trace)}
          style={styles.observation}
        >
          History fixture
        </Text>
        {release ? (
          <Pressable
            accessibilityRole="button"
            testID="daily-reminder-history-release"
            style={styles.release}
            onPress={release}
          >
            <Text>Release History</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function registerDailyReminderHistoryFixture(failHistory: boolean) {
  AppRegistry.registerComponent(appName, () => () => (
    <DailyReminderHistoryFixture failHistory={failHistory} />
  ));
}
