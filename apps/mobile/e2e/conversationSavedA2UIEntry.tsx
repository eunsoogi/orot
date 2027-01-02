import '../src/agent/polyfills';
import { useEffect, useState } from 'react';
import {
  AppRegistry,
  Linking,
  NativeModules,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MeasuredLocalLayout } from '../src/navigation/MeasuredNavigationSurface';
import { name as appName } from '../app.json';
import { ConversationReadOnlyRoute } from '../src/aiFeatures/integration/ConversationReadOnlyRoute';
import { createConversationSessionOptions } from '../src/aiFeatures/integration/conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { createAiFeatureServices } from '../src/aiFeatures/integration/featureServices';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { createNavigationController } from '../src/navigation/navigationController';
import type { ArchivedA2UILayout } from '../src/ragConversation/conversationA2UIArchive';
import { ConversationScreen } from '../src/ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../src/ragConversation/ConversationSessionsContext';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';

const sessionId = 'synthetic-saved-layout-session';
const unsupportedId = 'synthetic-unsupported-archive';
const updatedAt = '2035-01-01T09:01:00.000Z';
const unsupportedLayout = {
  version: 1,
  tree: [
    'Column',
    0,
    ['Button', { action: { url: 'https://example.invalid' } }],
  ],
};
const leaveState = {
  readState: () => ({
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  }),
};

/** Reuse the sanitized Column and unsupported-action inputs from the SQLite archive boundary. */
async function prepare() {
  if (!NativeModules.OrotTestControl) throw new Error('Missing test control');
  const db = await openLocalAgentMemoryDatabase();
  const data = await openAiFeatureLocalData();
  const storage = await data.openConversationArtifactStorage?.();
  if (!storage) throw new Error('Missing Conversation archive');
  const generation = await storage.currentGeneration();
  // Do not seed or edit a container with retained Conversation content.
  if (
    (await db.execute('SELECT 1 FROM conversation_artifacts LIMIT 1')).rows
      .length
  )
    throw new Error('Expected an empty synthetic Conversation archive');
  await storage.createSession(sessionId, generation);
  const fixtures = [
    {
      id: 'synthetic-read-only-archive',
      createdAt: '2035-01-01T09:00:00.000Z',
      question: 'Saved read-only preview',
      answer: 'Synthetic first paragraph.\n\nSynthetic second paragraph.',
      archivedA2UILayout: { version: 1, tree: ['Column', 0, 0] } as const,
    },
    {
      id: unsupportedId,
      createdAt: updatedAt,
      question: 'Saved unsupported action',
      answer: 'Original synthetic opening.\n\nOriginal synthetic ending.',
      // Commit the legacy shape through the fixture writer and let the real
      // archive reader decide whether it may reach the restored renderer.
      archivedA2UILayout: unsupportedLayout as unknown as ArchivedA2UILayout,
    },
  ];
  for (const turn of fixtures) {
    await storage.startRequest({
      id: turn.id,
      sessionId,
      sessionVersion: 0,
      createdAt: turn.createdAt,
      question: turn.question,
    });
    await storage.append({
      ...turn,
      sessionId,
      providerId: 'synthetic',
      modelId: 'synthetic',
      status: 'complete',
      sources: [],
      citations: [],
    });
  }
  // A fallback without the legacy input in SQLite would not exercise rejection.
  const { rows } = await db.execute(
    'SELECT result_json FROM conversation_artifacts WHERE id = ?',
    [unsupportedId],
  );
  const value = JSON.parse(String(rows[0]?.result_json));
  if (
    JSON.stringify(value.archivedA2UILayout) !==
    JSON.stringify(unsupportedLayout)
  )
    throw new Error('Unsupported archive fixture did not reach SQLite');

  const loadLocalData = async () => data;
  return {
    options: createConversationSessionOptions({
      loadLocalData,
      registry: new LocalEvidenceReferenceRegistry(),
    }),
    services: createAiFeatureServices(
      { authorize: async () => 'renewal_required' },
      { loadLocalData },
    ),
  };
}

let preparing: ReturnType<typeof prepare> | undefined;

/** History presents the current attached store. Its navigation must not select
 * another session or return to the editable composer. */
function AttachSavedReply({
  onState,
}: {
  readonly onState: (state: 'ready' | 'failed') => void;
}) {
  const store = useConversationSessions();
  useEffect(() => {
    const owner = new AbortController();
    store
      .attachExisting(sessionId, 0, updatedAt, true, undefined, owner.signal)
      .then(
        () => {
          if (!owner.signal.aborted) onState('ready');
        },
        () => {
          if (!owner.signal.aborted) onState('failed');
        },
      );
    return () => owner.abort();
  }, [onState, store]);
  return null;
}

function Probe() {
  const [controller] = useState(() =>
    createNavigationController<'conversation' | 'conversation-history'>(
      'conversation',
    ),
  );
  const [setup, setSetup] = useState<Awaited<ReturnType<typeof prepare>>>();
  const [status, setStatus] = useState('preparing');
  const [sources, setSources] = useState(0);
  const [links, setLinks] = useState(0);
  const [sends, setSends] = useState(0);

  useEffect(() => {
    let mounted = true;
    const original = Linking.openURL;
    // Observe a leaked invocation without letting a synthetic URL leave the app.
    const observe: typeof original = async () => {
      if (mounted) setLinks(total => total + 1);
    };
    Linking.openURL = observe;
    (preparing ??= prepare()).then(
      value => {
        if (!mounted) return;
        setSetup(value);
      },
      () => {
        if (mounted) setStatus('failed');
      },
    );
    return () => {
      mounted = false;
      if (Linking.openURL === observe) Linking.openURL = original;
    };
  }, []);

  return (
    <MeasuredLocalLayout>
      <View style={styles.root}>
        {setup && (
          <ConversationSessionsProvider options={setup.options}>
            <AttachSavedReply onState={setStatus} />
            {status === 'ready' && (
              <NavigationRouteAdapter
                controller={controller}
                leaveState={leaveState}
              >
                {navigation =>
                  navigation.route.name === 'conversation-history' ? (
                    <ConversationReadOnlyRoute
                      navigationRouteKey={navigation.route.key}
                      isEntryCurrent={navigation.ownership?.isCurrent}
                      ownsConversationPresentation={
                        navigation.ownership?.isRouteActive
                      }
                      onBack={navigation.onBack}
                      onOpenSource={() => setSources(total => total + 1)}
                      services={setup.services}
                    />
                  ) : (
                    <ConversationScreen
                      navigationRouteKey={navigation.route.key}
                      onBack={navigation.onBack}
                      onOpenHistory={() =>
                        navigation.push('conversation-history')
                      }
                      onOpenSource={() => setSources(total => total + 1)}
                      onSend={async () => {
                        setSends(total => total + 1);
                        return { status: 'unavailable' };
                      }}
                    />
                  )
                }
              </NavigationRouteAdapter>
            )}
          </ConversationSessionsProvider>
        )}
        <View pointerEvents="none" style={styles.receipt}>
          <Text testID="saved-layout-fixture-receipt">
            {`${status}; source=${sources}; link=${links}; send=${sends}`}
          </Text>
        </View>
      </View>
    </MeasuredLocalLayout>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  receipt: { position: 'absolute', top: 0, left: 0 },
});

AppRegistry.registerComponent(appName, () => Probe);
