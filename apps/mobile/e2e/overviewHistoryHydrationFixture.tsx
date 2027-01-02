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
import {
  seedOverviewHistoryHydration,
  type HistoryHydrationTarget,
} from './overviewHistoryHydrationSeed';
import { overviewHistoryHydrationDependencies } from './overviewHistoryHydrationDependencies';

let preparation: Promise<HistoryHydrationTarget> | undefined;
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
    const target = await seedOverviewHistoryHydration(
      db,
      await openLocalStorage(),
      variant,
    );
    await prepareMedicalDocumentPhotoAppearance(settings, appearanceStore);
    return target;
  })());
}

/** Reuse the stock App and the existing neutral encrypted appearance in the
 * known signed-out test launch. Do not mount after a failed seed or write. */
export function OverviewHistoryHydrationProbeEntry() {
  const [state, setState] = useState<
    'preparing' | 'failed' | { target: HistoryHydrationTarget }
  >('preparing');
  useEffect(() => {
    let active = true;
    prepareProbe().then(
      target => {
        if (active) setState({ target });
      },
      () => {
        if (active) setState('failed');
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return typeof state === 'object' ? (
    <OverviewHistoryHydrationApp target={state.target} />
  ) : (
    <Text testID="history-fixture-preparation-state">{state}</Text>
  );
}

function OverviewHistoryHydrationApp({
  target,
}: {
  readonly target: HistoryHydrationTarget;
}) {
  const [read, setRead] = useState<'idle' | 'held' | 'cancelled'>('idle');
  const gate = useMemo(() => {
    let release: () => void = () => {};
    let finished = false;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    return {
      dependencies: overviewHistoryHydrationDependencies(target, signal => {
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
  }, [target]);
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
