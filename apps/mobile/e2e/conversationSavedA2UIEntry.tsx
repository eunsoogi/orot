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
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { name as appName } from '../app.json';
import { createConversationSessionOptions } from '../src/aiFeatures/integration/conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { createNavigationController } from '../src/navigation/navigationController';
import type { ArchivedA2UILayout } from '../src/ragConversation/conversationA2UIArchive';
import { ConversationHistoryScreen } from '../src/ragConversation/ConversationHistoryScreen';
import { ConversationScreen } from '../src/ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../src/ragConversation/ConversationSessionsContext';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';

const sessionId = 'synthetic-saved-layout-session';
const unsupportedId = 'synthetic-unsupported-archive';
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
      createdAt: '2035-01-01T09:01:00.000Z',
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

  return createConversationSessionOptions({
    loadLocalData: async () => data,
    registry: new LocalEvidenceReferenceRegistry(),
  });
}

let preparing: ReturnType<typeof prepare> | undefined;

function Probe() {
  const [controller] = useState(() =>
    createNavigationController<'conversation' | 'history'>('conversation'),
  );
  const [options, setOptions] = useState<Awaited<ReturnType<typeof prepare>>>();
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
        setOptions(value);
        setStatus('ready');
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
    <SafeAreaProvider>
      <View style={styles.root}>
        {options && (
          <ConversationSessionsProvider options={options}>
            <NavigationRouteAdapter
              controller={controller}
              leaveState={leaveState}
            >
              {navigation =>
                navigation.route.name === 'history' ? (
                  <ConversationHistoryScreen onBack={navigation.onBack} />
                ) : (
                  <ConversationScreen
                    navigationRouteKey={navigation.route.key}
                    onBack={navigation.onBack}
                    onOpenHistory={() => navigation.push('history')}
                    onOpenSource={() => setSources(total => total + 1)}
                    onSend={async () => {
                      setSends(total => total + 1);
                      return { status: 'unavailable' };
                    }}
                  />
                )
              }
            </NavigationRouteAdapter>
          </ConversationSessionsProvider>
        )}
        <View pointerEvents="none" style={styles.receipt}>
          <Text testID="saved-layout-fixture-receipt">
            {`${status}; source=${sources}; link=${links}; send=${sends}`}
          </Text>
        </View>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  receipt: { position: 'absolute', top: 0, left: 0 },
});

AppRegistry.registerComponent(appName, () => Probe);
