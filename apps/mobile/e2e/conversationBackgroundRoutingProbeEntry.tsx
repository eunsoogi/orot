import '../src/agent/polyfills';
import { useState } from 'react';
import {
  AppRegistry,
  AppState,
  Button,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { name as appName } from '../app.json';
import { ConversationScreen } from '../src/ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../src/ragConversation/ConversationSessionsContext';
import { createConversationSessionOptions } from '../src/aiFeatures/integration/conversationSessionOptions';
import { createConversationSummaryIntegration } from '../src/aiFeatures/integration/conversationSummaryIntegration';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { useConversationVisibility } from '../src/aiFeatures/integration/useConversationVisibility';
import { createAppleSelectionOption } from '../src/providers/selection/options';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';
import { observeFixtureConversationLease } from './conversationLeaseProbeObservation';
import {
  afterBackgroundCommit,
  beforeBackgroundCommit,
  observeBackground,
  preflightBackgroundCommit,
  signalBackgroundFailure,
} from './conversationRetentionBackgroundProbe';
import type { ConversationSender } from '../src/ragConversation/conversationSessionTypes';

const answer = 'Synthetic routed response';
const registry = new LocalEvidenceReferenceRegistry();
let status = 'idle';
let publish: ((value: string) => void) | undefined;
let proposalCount = 0;
let dispatchCount = 0;
let owner: Awaited<ReturnType<typeof preflightBackgroundCommit>> | undefined;
let before: Awaited<ReturnType<typeof beforeBackgroundCommit>> | undefined;
let stayedBackground = true;
let requestSignal: AbortSignal | undefined;
let phaseObservation: ReturnType<typeof AppState.addEventListener> | undefined;
const database = openLocalAgentMemoryDatabase;

// The only provider entry is held until the real background transition and native grant.
const provider = new AppleFoundationModelsProvider({
  getAvailability: async () => ({ status: 'available' }),
  async generate() {
    proposalCount += 1;
    if (proposalCount !== 1 || !owner) throw new Error('Unexpected proposal');
    const background = new Promise<void>(resolve => {
      const subscription = observeBackground(() => {
        subscription.remove();
        resolve();
      });
    });
    status = 'proposal-ready';
    publish?.(status);
    await background;
    phaseObservation = AppState.addEventListener('change', phase => {
      if (phase !== 'background') stayedBackground = false;
    });
    try {
      before = await beforeBackgroundCommit(
        await database(),
        owner,
        requestSignal,
      );
      if (!before.continuedGrant || !stayedBackground)
        throw new Error('Continued grant unavailable');
      return {
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'synthetic',
            name: 'propose_conversation_template',
            arguments: { intent: 'ordinary' },
          },
        ],
      };
    } catch (error) {
      signalBackgroundFailure();
      throw error;
    }
  },
  async *stream() {
    throw new Error('Unexpected network or stream');
  },
  cancel: async () => {},
});
const option = { ...createAppleSelectionOption('available'), provider };
const selected = {
  status: 'ready' as const,
  selection: { providerId: provider.id, modelId: option.modelId },
  provider,
  modelId: option.modelId,
  option,
  remoteProcessing: false,
  recipient: 'Synthetic on-device',
};
const selectedAi = async () => selected;
const base = createConversationSessionOptions({
  loadLocalData: openAiFeatureLocalData,
  registry,
  selectedAi,
  captureSelectionWitness: () => id => (id === provider.id ? () => true : null),
});
const lease = observeFixtureConversationLease(base.execution);
const options = { ...base, execution: lease.execution };
const ordinary: ConversationSender = async (
  question,
  _history,
  signal,
  observer,
) => {
  dispatchCount += 1;
  if (dispatchCount !== 1 || !before || !owner || !signal || !observer)
    throw new Error('Unexpected ordinary dispatch');
  await observer.onRetentionCandidate!(
    {
      question,
      answer,
      providerId: provider.id,
      modelId: option.modelId,
      sources: [],
      citations: [],
    },
    signal,
  );
  await afterBackgroundCommit(await database(), before, () => stayedBackground);
  phaseObservation?.remove();
  return { status: 'answer', answer, citations: [] };
};
const integration = createConversationSummaryIntegration({
  consent: { authorize: async () => 'renewal_required' },
  dependencies: {},
  loadData: openAiFeatureLocalData,
  selectedAi,
  registry,
  diseaseRunner: async () => {
    throw new Error('Unexpected disease request');
  },
  sendRagMessage: ordinary,
  loadSavedVisitQuestions: async () => {
    throw new Error('Unexpected visit request');
  },
});
const send: ConversationSender = async (
  question,
  history,
  signal,
  observer,
) => {
  try {
    requestSignal = signal;
    await (
      await database()
    ).execute(
      'CREATE TABLE IF NOT EXISTS conversation_retention_probe_background (request_id TEXT NOT NULL, before_phase TEXT NOT NULL, after_phase TEXT NOT NULL, lease_before INTEGER NOT NULL, lease_after INTEGER NOT NULL)',
    );
    owner = await preflightBackgroundCommit(
      await database(),
      observer?.retentionRequestId,
      lease,
      signal,
    );
    const result = await integration.sendRagMessage(
      question,
      history,
      signal,
      observer,
    );
    if (result.status !== 'answer') signalBackgroundFailure();
    return result;
  } catch (error) {
    signalBackgroundFailure();
    throw error;
  }
};

function Probe() {
  const [display, setDisplay] = useState(status);
  publish = setDisplay;
  const isEntryCurrent = useConversationVisibility(
    () => true,
    false,
    false,
    true,
  );
  return (
    <SafeAreaProvider>
      <ConversationSessionsProvider options={options}>
        <View style={styles.root}>
          <Button
            testID="routing-probe-refresh"
            title="Read"
            onPress={async () => {
              const db = await database();
              const rows = await db.execute(
                'SELECT (SELECT COUNT(*) FROM conversation_requests) AS requests, (SELECT COUNT(*) FROM conversation_completions) AS completions',
              );
              setDisplay(
                `proposals:${proposalCount} dispatches:${dispatchCount} requests:${rows.rows[0].requests} completions:${rows.rows[0].completions}`,
              );
            }}
          />
          <Text testID="routing-probe-status">{display}</Text>
          <ConversationScreen
            onSend={send}
            isEntryCurrent={isEntryCurrent}
            onBack={() => {}}
            onOpenSource={() => {}}
          />
        </View>
      </ConversationSessionsProvider>
    </SafeAreaProvider>
  );
}
AppRegistry.registerComponent(appName, () => Probe);

const styles = StyleSheet.create({ root: { flex: 1 } });
