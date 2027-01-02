import '../src/agent/polyfills';
import { useState } from 'react';
import {
  AppRegistry,
  Button,
  NativeModules,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  continuousRetentionProbeSelection,
  continuousRetentionProbeChoices,
} from './continuousRetentionProbeSelection';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
} from '../src/navigation/MeasuredNavigationSurface';
import { name as appName } from '../app.json';
import { ConversationScreen } from '../src/ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../src/ragConversation/ConversationSessionsContext';
import { createConversationSessionOptions } from '../src/aiFeatures/integration/conversationSessionOptions';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { createNavigationController } from '../src/navigation/navigationController';
import { ProbeReadOnlyHistory } from './ProbeReadOnlyHistory';
import { appContentLayoutOwner } from '../src/navigation/appContentLayoutPolicy';
import { createNavigationRootTabs } from '../src/navigation/rootTabs';
import type { ConversationSender } from '../src/ragConversation/conversationSessionTypes';
import { conversationRetentionTimestampClock } from './conversationRetentionTimestampClock';
import { ContinuousRetentionProbeStatus } from './ContinuousRetentionProbeStatus';

const settings =
  NativeModules.SettingsManager?.settings ??
  NativeModules.SettingsManager?.getConstants?.().settings ??
  {};
const continuousEntry = settings.OROT_TEST_CONTINUOUS_RETENTION === 'YES';
const rootTabEntry =
  continuousEntry && settings.OROT_TEST_RETENTION_ROOT_TABS === 'YES';
const timestampClock =
  continuousEntry &&
  conversationRetentionTimestampClock(settings.OROT_TEST_RETENTION_CLOCK);

// This opt-in test entry uses the app's protected database; only synthetic values enter its counter.
const options = createConversationSessionOptions({
  loadLocalData: openAiFeatureLocalData,
  registry: new LocalEvidenceReferenceRegistry(),
  selectedAi: continuousEntry ? continuousRetentionProbeSelection : undefined,
});
let release: (() => void) | undefined;
let publish: ((value: string) => void) | undefined;
const partial = 'Synthetic partial response';
const answer = 'Synthetic committed response';

async function database() {
  const db = await openLocalAgentMemoryDatabase();
  await db.execute(
    'CREATE TABLE IF NOT EXISTS conversation_retention_probe_dispatches (id INTEGER PRIMARY KEY AUTOINCREMENT)',
  );
  return db;
}

/** A controllable sender exercises the actual session owner and encrypted request store. */
const send: ConversationSender = async (
  question,
  _history,
  signal,
  observer,
) => {
  const db = await database();
  await db.execute(
    'INSERT INTO conversation_retention_probe_dispatches DEFAULT VALUES',
  );
  // The timestamp case simulates one provider acceptance through the real delivery observer.
  if (timestampClock) observer?.onProviderReceipt?.('accepted');
  const boundary = await observer!.onPreviewBoundary!();
  await observer!.onPreviewPrepared!(boundary, {
    providerId: 'synthetic',
    modelId: 'synthetic',
    sources: [],
  });
  observer!.onTaskStreamEvent!({ type: 'started' });
  observer!.onTaskStreamEvent!({ type: 'text_delta', text: partial });
  await new Promise<void>(resolve => {
    release = resolve;
    signal?.addEventListener('abort', () => resolve(), { once: true });
  });
  release = undefined;
  if (signal?.aborted) return { status: 'failure', kind: 'cancelled' };
  await observer!.onRetentionCandidate!(
    {
      question,
      answer,
      providerId: 'synthetic',
      modelId: 'synthetic',
      sources: [],
      citations: [],
    },
    signal!,
  );
  publish?.(await readProbe());
  return { status: 'answer', answer, citations: [] };
};

/** Counts and checkpoint state expose no health data and survive the test process restart. */
async function readProbe() {
  await options.listSessions?.();
  const db = await database();
  const rows = await db.execute(
    "SELECT (SELECT COUNT(*) FROM conversation_retention_probe_dispatches) AS dispatches, (SELECT COUNT(*) FROM conversation_completions) AS completions, (SELECT COUNT(*) FROM conversation_request_previews WHERE body = ?) AS previews, (SELECT COUNT(*) FROM conversation_requests WHERE status = 'interrupted') AS interrupted",
    [partial],
  );
  const row = rows.rows[0];
  return `dispatches:${row.dispatches} completions:${row.completions} previews:${row.previews} interrupted:${row.interrupted}`;
}

function Probe() {
  const [otherTab, setOtherTab] = useState(false);
  const [controller] = useState(() =>
    createNavigationController<'root' | 'conversation' | 'history'>(
      rootTabEntry ? 'root' : 'conversation',
    ),
  );
  const [status, setStatus] = useState('unread');
  publish = setStatus;
  return (
    <MeasuredLocalLayout>
      <ConversationSessionsProvider options={options}>
        <View style={styles.root}>
          {/* Keep the opt-in navigation root at the production window origin;
              stacked probe controls would invalidate native keyboard coordinates. */}
          <MeasuredSurfaceContent
            edges={['top']}
            style={continuousEntry ? styles.overlayControls : undefined}
          >
            <View style={styles.controls}>
              <View style={styles.control}>
                <Button
                  testID={
                    timestampClock
                      ? 'retention-probe-age-submission'
                      : 'retention-probe-tab'
                  }
                  title={timestampClock ? 'Age' : otherTab ? 'Return' : 'Tab'}
                  onPress={() => {
                    if (timestampClock) timestampClock.ageSubmission();
                    else setOtherTab(value => !value);
                  }}
                />
              </View>
              <View style={styles.control}>
                <Button
                  testID="retention-probe-release"
                  title="Finish"
                  onPress={() => {
                    if (!release) return;
                    timestampClock && timestampClock.complete();
                    release();
                  }}
                />
              </View>
              <View style={styles.control}>
                <Button
                  testID="retention-probe-refresh"
                  title="Read"
                  onPress={() => {
                    readProbe()
                      .then(setStatus)
                      .catch(() => setStatus('unavailable'));
                  }}
                />
              </View>
            </View>
            {continuousEntry ? (
              <ContinuousRetentionProbeStatus status={status} />
            ) : (
              <Text testID="retention-probe-status">{status}</Text>
            )}
          </MeasuredSurfaceContent>
          {otherTab ? (
            <Text testID="retention-probe-other-tab">Other test tab</Text>
          ) : (
            <NavigationRouteAdapter
              controller={controller}
              contentLayoutOwner={
                rootTabEntry ? appContentLayoutOwner : 'scene'
              }
              rootTabs={
                rootTabEntry
                  ? createNavigationRootTabs('conversation', () => {})
                  : undefined
              }
              leaveState={{
                readState: () => ({
                  hasUnsavedChanges: false,
                  isRecording: false,
                  hasOngoingOperation: false,
                  revision: 0,
                  inputRevision: 0,
                }),
              }}
            >
              {navigation =>
                navigation.route.name === 'history' ? (
                  <ProbeReadOnlyHistory navigation={navigation} />
                ) : (
                  <ConversationScreen
                    navigationRouteKey={navigation.route.key}
                    onBack={navigation.onBack}
                    onOpenHistory={() => navigation.push('history')}
                    onOpenSource={() => {}}
                    onSend={send}
                    retainedActions={
                      continuousEntry
                        ? continuousRetentionProbeChoices
                        : undefined
                    }
                    onOpenDailyReport={continuousEntry ? () => {} : undefined}
                  />
                )
              }
            </NavigationRouteAdapter>
          )}
        </View>
      </ConversationSessionsProvider>
    </MeasuredLocalLayout>
  );
}

AppRegistry.registerComponent(appName, () => Probe);

const styles = StyleSheet.create({
  root: { flex: 1 },
  overlayControls: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
  },
  controls: { flexDirection: 'row', justifyContent: 'space-around' },
  control: { minWidth: 44, minHeight: 44, justifyContent: 'center' },
});
