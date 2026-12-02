import '../src/agent/polyfills';
import { useState } from 'react';
import { AppRegistry, Button, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { name as appName } from '../app.json';
import { createConversationSessionOptions } from '../src/aiFeatures/integration/conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { ConversationScreen } from '../src/ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../src/ragConversation/ConversationSessionsContext';
import type { ConversationScreenProps } from '../src/ragConversation/ConversationScreenProps';
import { selectConversationChoice } from '../src/ragConversation/selectConversationChoice';
import { setConversationEntryForSession } from '../src/ragConversation/useConversationEntryIntent';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';
import { signalBackgroundFailure } from './conversationRetentionBackgroundProbe';
import { conversationVisitPreparationVisualProps as visit } from './conversationVisitPreparationVisualFixture';

const options = createConversationSessionOptions({
  loadLocalData: openAiFeatureLocalData,
  registry: new LocalEvidenceReferenceRegistry(),
});
const native = options.execution;
const entry = visit.entryContext!;
const observed = { lease: '', ended: new Set<string>(), protectedLoss: false };
let controlledRelease = false;
let originalLease = '';
let releaseRequested = false;
let releasedLease = '';

/** Retire the exact real lease through its normal release API. Foreground reconciliation owns the interruption. */
async function releaseInBackground(id: string) {
  if (
    !native ||
    (await native.protectedDataAvailable()) !== true ||
    !(await native.isActive(id)) ||
    native.currentPhase?.() !== 'background'
  )
    return;
  native.end(id);
  if (
    !(await native.isActive(id)) &&
    native.currentPhase?.() === 'background' &&
    !observed.protectedLoss
  ) {
    releasedLease = id;
    signalBackgroundFailure();
  }
}

// Record the real bridge event for this lease and let the production owner
// process it unchanged. The fixture never sends a phase or expiry event.
const observedExecution = native && {
  ...native,
  ...(native.beginPreparation && {
    async beginPreparation(id: string) {
      const granted = (await native.beginPreparation?.(id)) === true;
      if (granted) observed.lease = id;
      return granted;
    },
  }),
  async begin(id: string) {
    const granted = await native.begin(id);
    if (granted) observed.lease = id;
    return granted;
  },
  subscribe(listener: Parameters<typeof native.subscribe>[0]) {
    return native.subscribe(event => {
      if (
        event.kind === 'expired' &&
        event.requestId === observed.lease &&
        !event.reason
      )
        observed.ended.add(event.requestId);
      if (event.kind === 'protectedData' && !event.available)
        observed.protectedLoss = true;
      listener(event);
      if (
        controlledRelease &&
        originalLease &&
        !releaseRequested &&
        event.kind === 'phase' &&
        native.currentPhase?.() === 'background'
      ) {
        releaseRequested = true;
        releaseInBackground(originalLease).catch(() => {});
      }
    });
  },
};
const sessionOptions = { ...options, execution: observedExecution };

function VisitRetryConversation() {
  const store = useConversationSessions();
  const [status, setStatus] = useState('awaiting-visit');
  const [probe] = useState(() => ({
    starts: 0,
    generic: 0,
    original: '',
    retry: '',
  }));
  const prepare: NonNullable<
    ConversationScreenProps['prepareVisitQuestions']
  > = async (request, history, signal, observer, context) => {
    const id = observer?.retentionRequestId;
    if (
      !native?.bridgeAvailable ||
      !observed.lease ||
      !id ||
      observed.lease !== id ||
      !signal ||
      context !== entry
    )
      return { status: 'failure', kind: 'unavailable' };
    probe.starts++;
    if (probe.starts === 1) {
      probe.original = id;
      originalLease = id;
      setStatus('visit-held');
      // No continued work or checkpoint is requested for this synthetic wait.
      // The native short lease can end it while the app is really in background.
      await new Promise<void>(resolve => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => resolve(), { once: true });
      });
      return { status: 'failure', kind: 'cancelled' };
    }
    if (
      probe.starts !== 2 ||
      id === probe.original ||
      (controlledRelease
        ? releasedLease !== probe.original || observed.ended.size !== 0
        : !observed.ended.has(probe.original) || observed.ended.size !== 1) ||
      observed.protectedLoss
    )
      return { status: 'failure', kind: 'unavailable' };
    probe.retry = id;
    const result = await visit.prepareVisitQuestions!(
      request,
      history,
      signal,
      observer,
      context,
    );
    if (result.status !== 'answer') return result;
    await observer?.onRetentionCandidate?.(
      {
        question: request,
        answer: result.answer,
        providerId: 'synthetic',
        modelId: 'synthetic',
        sources: [],
        citations: [],
      },
      signal,
    );
    return result;
  };

  async function readback() {
    const db = await openLocalAgentMemoryDatabase();
    const rows = await db.execute(
      `SELECT
          (SELECT status FROM conversation_requests WHERE id = ?) AS original_status,
          original.interruption_reason AS original_reason,
          (SELECT status FROM conversation_requests WHERE id = ?) AS retry_status,
          (SELECT COUNT(*) FROM conversation_completions WHERE session_id = original.session_id) AS completions,
          (SELECT COUNT(*) FROM conversation_completions WHERE session_id = original.session_id AND request_id = ?) AS retry_completions
        FROM conversation_requests original WHERE original.id = ?`,
      [probe.original, probe.retry, probe.retry, probe.original],
    );
    const row = rows.rows[0];
    const snapshot = store.getSnapshot();
    const cards = snapshot.sessions
      .find(session => session.id === snapshot.activeId)
      ?.messages.filter(
        message =>
          message.visitQuestions?.appointment.id === entry.appointmentId,
      ).length;
    setStatus(
      row
        ? `starts:${probe.starts} generic:${probe.generic} expiry:${observed.ended.size} released:${Number(releasedLease === probe.original)} protectedLoss:${Number(observed.protectedLoss)} original:${row.original_status} reason:${row.original_reason} retry:${row.retry_status} completions:${row.completions} retryCompletions:${row.retry_completions} targetCards:${cards}`
        : 'readback-unavailable',
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.controls}>
        <Button
          title="Read retry result"
          testID="visit-retry-readback"
          onPress={() => {
            readback().catch(() => setStatus('readback-unavailable'));
          }}
        />
        <Text testID="visit-retry-status">{status}</Text>
      </View>
      <ConversationScreen
        navigationRouteKey="visit-retry-lifecycle"
        onBack={() => undefined}
        onOpenSource={() => undefined}
        onSend={async () => {
          probe.generic++;
          setStatus('unexpected-ordinary-send');
          return { status: 'failure', kind: 'unavailable' };
        }}
        prepareVisitQuestions={prepare}
        renderVisitQuestions={visit.renderVisitQuestions}
        retainedActions={{
          visitQuestions: () => {
            if (!selectConversationChoice(store, 'visit-questions', () => true))
              return;
            setConversationEntryForSession(
              store,
              store.getSnapshot().activeId,
              entry,
            );
          },
        }}
      />
    </SafeAreaView>
  );
}

function Probe() {
  return (
    <SafeAreaProvider>
      <ConversationSessionsProvider options={sessionOptions}>
        <VisitRetryConversation />
      </ConversationSessionsProvider>
    </SafeAreaProvider>
  );
}

export function registerVisitRetryLifecycleProbe(release: boolean) {
  controlledRelease = release;
  AppRegistry.registerComponent(appName, () => Probe);
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  controls: { paddingHorizontal: 8 },
});
