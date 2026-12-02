import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { useEffect, useMemo, useState } from 'react';
import { Button, NativeModules, StyleSheet, Text, View } from 'react-native';
import App from '../App';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { openLocalConversationArchiveDatabase } from '../src/storage/secureConversationArchiveDatabase';
import {
  getCipherVersion,
  openLocalStorage,
} from '../src/storage/secureDatabase';
import { prepareMedicalDocumentPhotoAppearance } from './medicalDocumentPhotoAppearanceFixture';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import {
  historyFixtureModel as model,
  historyFixtureReportId as runId,
  seedOverviewHistoryHydration,
} from './overviewHistoryHydrationSeed';
const provider = new InMemoryFakeLanguageModelProvider({
  id: model.providerId,
  error: {
    code: 'invalid_request',
    message: 'No inference in History fixture.',
    retryable: false,
  },
});

/** Delay one exact old report resolvable only on History. Do not hold a SQL
 * transaction or bypass any production source/revision check. */
export function overviewHistoryHydrationDependencies(
  wait: (signal: AbortSignal) => Promise<void>,
): AiFeatureServiceDependencies {
  return {
    selectedAi: {
      selectionStore: {
        load: async () => model,
        save: async () => {
          throw new Error('The History fixture never changes selection.');
        },
        clear: async () => {
          throw new Error('The History fixture never changes selection.');
        },
      },
      loadAppleOption: async () => ({
        provider,
        modelId: model.modelId,
        displayName: 'Synthetic History',
        privacyBoundary: 'on-device',
        availability: { status: 'available' },
      }),
    },
    loadLocalData: async () => {
      const data = await openAiFeatureLocalData();
      return {
        ...data,
        summaryArtifactDiscovery: async registry => {
          const discovery = await data.summaryArtifactDiscovery?.(registry);
          if (!discovery)
            throw new Error('History needs the actual local discovery reader');
          return {
            ...discovery,
            async read(id, signal) {
              if (id === runId) {
                if (!signal)
                  throw new Error('Protected fixture read requires a signal');
                await wait(signal);
              }
              return discovery.read(id, signal);
            },
          };
        },
      };
    },
  };
}

let preparation: Promise<unknown> | undefined;
function prepareProbe() {
  return (preparation ??= (async () => {
    const manager = NativeModules.SettingsManager;
    const settings = manager?.settings ?? manager?.getConstants?.().settings;
    const variant = settings?.OROT_TEST_OVERVIEW_HISTORY_HYDRATION;
    if (
      settings?.OROT_TEST_PROFILE !== 'core' ||
      settings.OROT_E2E_PROBE !== 'medical-document-import' ||
      settings.OROT_TEST_ASSISTANT_APPEARANCE !== 'synthetic' ||
      (variant !== 'empty' && variant !== 'short' && variant !== 'long') ||
      settings.OROT_TEST_SAVED_DOCUMENT_NAVIGATION !== undefined ||
      settings.OROT_TEST_SENT_PHOTO !== undefined ||
      !NativeModules.OrotTestControl
    )
      throw new Error('An owned synthetic History entry is required');
    const db = await openLocalConversationArchiveDatabase();
    if (!(await getCipherVersion())) throw new Error('SQLCipher unavailable');
    await seedOverviewHistoryHydration(db, await openLocalStorage(), variant);
    await prepareMedicalDocumentPhotoAppearance(settings, appearanceStore);
  })());
}

/** Reuse the stock App and the existing neutral encrypted appearance in the
 * known signed-out test launch. Do not mount after a failed seed or write. */
export function OverviewHistoryHydrationProbeEntry() {
  const [state, setState] = useState('preparing');
  useEffect(() => {
    let active = true;
    prepareProbe().then(
      () => {
        if (active) setState('ready');
      },
      () => {
        if (active) setState('failed');
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return state === 'ready' ? (
    <OverviewHistoryHydrationApp />
  ) : (
    <Text testID="history-fixture-preparation-state">{state}</Text>
  );
}

function OverviewHistoryHydrationApp() {
  const [read, setRead] = useState<'idle' | 'held' | 'cancelled'>('idle');
  const gate = useMemo(() => {
    let release: () => void = () => {};
    let finished = false;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    return {
      dependencies: overviewHistoryHydrationDependencies(signal => {
        if (finished || signal.aborted) return Promise.resolve();
        setRead('held');
        return new Promise<void>(resolve => {
          const settle = () => {
            signal.removeEventListener('abort', cancel);
            resolve();
          };
          const cancel = () => {
            setRead('cancelled');
            settle();
          };
          // Observe the production reader's signal instead of simulating a lock or revocation.
          signal.addEventListener('abort', cancel, { once: true });
          held.then(settle);
        });
      }),
      finish() {
        finished = true;
        setRead('idle');
        release();
      },
    };
  }, []);
  return (
    <View style={styles.root}>
      <App aiFeatureServiceDependencies={gate.dependencies} />
      {read === 'held' ? (
        <View style={styles.control} pointerEvents="box-none">
          <Button
            title="Release synthetic History report"
            testID="history-fixture-release-report"
            onPress={gate.finish}
          />
        </View>
      ) : null}
      {read === 'cancelled' ? (
        <Text style={styles.control} testID="history-fixture-read-cancelled">
          Protected History read cancelled
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // Keep the real viewport unchanged. The button does not send a scroll event.
  control: { position: 'absolute', left: 8, top: '33%', zIndex: 100 },
});
