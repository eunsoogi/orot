import '../src/agent/polyfills';
import { useEffect, useState } from 'react';
import { AppRegistry, NativeModules, StyleSheet, Text } from 'react-native';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
} from '../src/navigation/MeasuredNavigationSurface';
import { HealthObservationSchema } from '@orot/domain';
import { waitForSavedReportSourceRead } from './savedReportSourceReadGate';
import { name as appName } from '../app.json';
import { ConversationSourcePresentationScopes } from '../src/aiFeatures/integration/ConversationSourcePresentationScopes';
import { DailyReportSourceSheetTestStatus } from '../src/aiFeatures/integration/DailyReportConversationSourceLinks';
import { createConversationSessionOptions } from '../src/aiFeatures/integration/conversationSessionOptions';
import { createDailyReportFeature } from '../src/aiFeatures/integration/dailyReportFeature';
import { createDailyReportSourceResolver } from '../src/aiFeatures/integration/dailyReportSources';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { createNavigationController } from '../src/navigation/navigationController';
import { ConversationScreen } from '../src/ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../src/ragConversation/ConversationSessionsContext';
import { saveReport } from '../src/ragConversation/testSupport/savedDailyReportSheetFixture';
import { createDailyReportStorage } from '../src/storage/dailyReportStorage';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../src/storage/secureDatabase';

const sessionId = 'synthetic-saved-report-conversation';
const createdAt = '2026-10-05T00:00:00.000Z';
const sourceAt = '2026-10-01T01:00:00.000Z';
const releaseDelayMs = 3_000;
const navigation = createNavigationController('conversation');
const routeKey = navigation.getSnapshot().currentRoute.key;
const isCurrent = () => navigation.getSnapshot().currentRoute.key === routeKey;
const owner = Object.assign(isCurrent, {
  route: { isCurrent, subscribe: navigation.subscribe },
});

/** Seed only an empty test container and restore through the production archive. */
async function prepare() {
  if (!NativeModules.OrotTestControl) throw new Error('Missing test control');
  const db = await openLocalAgentMemoryDatabase();
  const repository = await openLocalStorage();
  const data = await openAiFeatureLocalData();
  const storage = await data.openConversationArtifactStorage?.();
  if (
    !storage ||
    (await storage.listSessions()).items.length ||
    (await repository.list('health_observation')).length
  )
    throw new Error('Expected an empty Conversation report fixture');
  await storage.createSession(sessionId, await storage.currentGeneration());
  const inside = HealthObservationSchema.parse({
    id: 'synthetic-conversation-report-source',
    effectiveAt: sourceAt,
    recordedAt: sourceAt,
    ingestedAt: sourceAt,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept: 'heart_rate',
    value: { kind: 'quantity', amount: 72, unit: 'count/min' },
  });
  const report = createDailyReportStorage(db);
  await saveReport(
    {
      db,
      inside,
      repository,
      async save(id, fields) {
        const question = 'What is in my saved synthetic report?';
        await storage.startRequest({
          id,
          sessionId,
          sessionVersion: 0,
          question,
          createdAt,
        });
        const artifact = {
          id,
          sessionId,
          createdAt,
          question,
          answer: '',
          providerId: 'synthetic',
          modelId: 'synthetic',
          status: 'complete' as const,
          sources: [],
          citations: [],
          ...fields,
        };
        await storage.append(artifact);
        return artifact;
      },
    },
    report,
    'synthetic-conversation-report',
    'UTC',
    createdAt,
  );
  return data;
}

let preparing: ReturnType<typeof prepare> | undefined;

/** The first discovery read settles on cancellation; the reopened sheet renders after a controlled slow read. */
function resolver(
  fixture: Awaited<ReturnType<typeof prepare>>,
  registry: LocalEvidenceReferenceRegistry,
  observe: (status: string) => void,
) {
  let firstReadSignal: AbortSignal | undefined;
  const resolve = createDailyReportSourceResolver({
    report: createDailyReportFeature(
      {
        async authorize() {
          throw new Error('Source presentation must not request a provider');
        },
      },
      {},
    ),
    registry,
    data: async () => ({
      ...fixture,
      async summaryArtifactDiscovery(evidenceRegistry) {
        const discovery =
          await fixture.summaryArtifactDiscovery!(evidenceRegistry);
        return {
          ...discovery,
          async read(runId, signal) {
            if (!signal || signal.aborted) return null;
            const holdUntilCancelled = !firstReadSignal;
            if (holdUntilCancelled) firstReadSignal = signal;
            const ready = await waitForSavedReportSourceRead(
              signal,
              holdUntilCancelled ? undefined : releaseDelayMs,
              holdUntilCancelled
                ? () => observe('held protected source read')
                : undefined,
            );
            return ready ? discovery.read(runId, signal) : null;
          },
        };
      },
    }),
  });
  return async (...args: Parameters<typeof resolve>) => {
    const result = await resolve(...args);
    if (args[3] === firstReadSignal && args[3].aborted)
      observe('cancelled after held read');
    return result;
  };
}

function RestoredConversation({
  observe,
}: {
  observe: (status: string) => void;
}) {
  const sessions = useConversationSessions();
  useEffect(() => {
    sessions.attachExisting(sessionId, 0, createdAt).catch(() => {
      observe('failed to restore');
    });
  }, [observe, sessions]);
  return (
    <ConversationScreen
      isEntryCurrent={owner}
      navigationRouteKey={routeKey}
      onBack={() => {}}
      onOpenSource={() => observe('unexpected source navigation')}
      onSend={async () => {
        throw new Error('The saved report must not dispatch a provider');
      }}
    />
  );
}

function Probe() {
  const [status, setStatus] = useState('preparing');
  const [ready, setReady] = useState<{
    options: ReturnType<typeof createConversationSessionOptions>;
    dailyReportSources: ReturnType<typeof resolver>;
  }>();
  useEffect(() => {
    let mounted = true;
    (preparing ??= prepare()).then(
      fixture => {
        if (!mounted) return;
        const registry = new LocalEvidenceReferenceRegistry();
        setReady({
          options: createConversationSessionOptions({
            loadLocalData: async () => fixture,
            registry,
          }),
          dailyReportSources: resolver(fixture, registry, setStatus),
        });
        setStatus('ready');
      },
      () => {
        if (mounted) setStatus('failed to seed');
      },
    );
    return () => {
      mounted = false;
    };
  }, []);
  return (
    <MeasuredLocalLayout>
      <MeasuredSurfaceContent style={styles.root}>
        <Text testID="saved-report-source-fixture-status">{status}</Text>
        {ready && (
          <DailyReportSourceSheetTestStatus.Provider
            value={
              status === 'held protected source read' ? (
                <Text testID="saved-report-source-held-read">{status}</Text>
              ) : null
            }
          >
            <ConversationSourcePresentationScopes
              owner={owner}
              services={ready}
              onOpenSource={() => {}}
            >
              <ConversationSessionsProvider options={ready.options}>
                <RestoredConversation observe={setStatus} />
              </ConversationSessionsProvider>
            </ConversationSourcePresentationScopes>
          </DailyReportSourceSheetTestStatus.Provider>
        )}
      </MeasuredSurfaceContent>
    </MeasuredLocalLayout>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });

AppRegistry.registerComponent(appName, () => Probe);
