import { useEffect, useState } from 'react';
import { NativeModules, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { saveModelSettingsConsent } from '../src/agent/execution/saveModelSettingsConsent';
import { settingsConsentRecipient } from '../src/agent/execution/settingsConsentRecipient';
import { EncounterReviewPanel } from '../src/encounterReview/EncounterReviewPanel';
import { beginAppleTranscriptRevision } from '../src/encounterReview/appleTranscriptNative';
import { AppButton } from '../src/layout/AppButton';
import { AppText } from '../src/layout/AppText';
import { providerSelectionStore } from '../src/providers/selection/keychainSelectionStore';
import { openLocalStorage } from '../src/storage/secureDatabase';
import { SelectedEncounterDetailFixture } from './selectedEncounterDetailFixture';
import {
  seedSelectedEncounterDetails,
  seedSelectedEncounterDispatch,
} from './selectedEncounterRecordings';

const fixture = NativeModules.OrotSelectedEncounterPageOwner as {
  selectedEncounterFixture(action: string): Promise<unknown>;
  hasSelectedEncounterPageIssuer(): Promise<boolean>;
};
const accountFixture = NativeModules.OpenAIProviderModule as {
  prepareSyntheticFixture(scenario: 'completed'): Promise<{
    issuedClientID: string;
  }>;
  restoreSyntheticAccountForSignIn(): Promise<void>;
};

async function provision(sourceId: string, detail: boolean) {
  // The saved-detail case exercises first install in this very process.
  // The separate Stop/revocation diagnostic retains its existing-file control.
  const startup = detail ? 'verify-empty' : 'seed';
  let stage:
    | typeof startup
    | 'storage-open'
    | 'issuer'
    | 'recording'
    | 'account'
    | 'settings' = startup;
  try {
    if ((await fixture.selectedEncounterFixture(startup)) !== true)
      return `fixture-${startup}-failed`;
    stage = 'storage-open';
    const repository = await openLocalStorage();
    stage = 'issuer';
    if (!(await fixture.hasSelectedEncounterPageIssuer()))
      return 'fixture-issuer-failed';
    stage = 'recording';
    if (detail) await seedSelectedEncounterDetails(repository, sourceId);
    else await seedSelectedEncounterDispatch(repository, sourceId);
    stage = 'account';
    const { issuedClientID } =
      await accountFixture.prepareSyntheticFixture('completed');
    await accountFixture.restoreSyntheticAccountForSignIn();
    stage = 'settings';
    const modelId = 'gpt-synthetic';
    const providerId = `chatgpt-plan:${issuedClientID}:${modelId}`;
    const recipient = settingsConsentRecipient(providerId);
    if (!recipient) return 'fixture-settings-failed';
    await saveModelSettingsConsent({
      slot: 'conversation',
      selection: { providerId, modelId },
      remote: true,
      recipient,
      store: providerSelectionStore,
      signal: new AbortController().signal,
      isCurrent: () => true,
    });
    return 'ready';
  } catch {
    // Only the closed setup stage is observable, even when native errors
    // include credentials, recording details, or a protected file path.
    return `fixture-${stage}-failed`;
  }
}

const noInteraction = () => {};

/** Admit a fresh install before opening storage, then read the revised tail
 * through the production Apple bridge without provisioning any model account. */
async function verifyAppleProtectedRead(base: string, signal: AbortSignal) {
  let stage = 'verify-empty';
  try {
    if ((await fixture.selectedEncounterFixture(stage)) !== true)
      return 'fixture-verify-empty-failed';
    stage = 'storage-open';
    const repository = await openLocalStorage();
    stage = 'recording';
    await seedSelectedEncounterDetails(repository, base);
    stage = 'apple-protected-read';
    const source = `${base}:9`;
    const operation =
      'encounter-local-long-' + base.slice(-36).replace(/-/g, '');
    const lease = await beginAppleTranscriptRevision(
      operation,
      source,
      signal,
      () => !signal.aborted,
    );
    if (!lease) return 'fixture-apple-protected-read-failed';
    try {
      const first = await lease.readPage(0);
      const last = await lease.readPage(1);
      // Page width alone could hide repeated or reordered segments. Check the
      // revision fields separately from the IDs and verify the correction text.
      if (
        first?.done === false &&
        first.segments.length === 8 &&
        first.segments.every(
          (segment, ordinal) =>
            segment.id === `${source}:segment:${ordinal}:r1` &&
            segment.revision === 1,
        ) &&
        last?.done === true &&
        last.segments.length === 1 &&
        last.segments[0]?.id === `${source}:segment:8:r2` &&
        last.segments[0].revision === 2 &&
        last.segments[0].text === '합성약을 논의하고 추적 방문을 계획해요.' &&
        lease.confirm()
      )
        return 'apple-protected-read-ready';
    } finally {
      lease.dispose();
    }
  } catch {
    // Report only the failing boundary, never a receipt or transcript payload.
  }
  return `fixture-${stage}-failed`;
}

/** The probe supplies only fixture data, persistence and observation. The
 * production panel owns Start, Stop, authorization and the V1 call. */
export function SelectedEncounterDeviceProbe() {
  const settings =
    NativeModules.SettingsManager?.settings ??
    NativeModules.SettingsManager?.getConstants?.().settings ??
    {};
  const token = String(settings.OROT_REVIEW_FIXTURE ?? '');
  const sourceId = 'synthetic-selected-encounter-' + token;
  const detail =
    settings.OROT_SELECTED_ENCOUNTER_DETAIL === 'YES' ||
    settings.OROT_SELECTED_ENCOUNTER_DETAIL === true;
  const appleRead =
    settings.OROT_SELECTED_ENCOUNTER_APPLE_READ === 'YES' ||
    settings.OROT_SELECTED_ENCOUNTER_APPLE_READ === true;
  const [ready, setReady] = useState(false);
  const [setup, setSetup] = useState('loading');
  const [report, setReport] = useState('');
  const [control, setControl] = useState('');
  const [panelRevision, setPanelRevision] = useState(0);
  useEffect(() => {
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(token)) {
      setSetup('invalid-fixture');
      return;
    }
    if (appleRead) {
      const lifetime = new AbortController();
      verifyAppleProtectedRead(sourceId, lifetime.signal).then(outcome => {
        if (!lifetime.signal.aborted) setSetup(outcome);
      });
      return () => lifetime.abort();
    }
    provision(sourceId, detail).then(outcome => {
      setReady(outcome === 'ready');
      setSetup(outcome);
    });
  }, [sourceId, token, detail, appleRead]);

  // Count-only polling starts after setup and stays on the opt-in probe.
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const timer = setInterval(() => {
      fixture.selectedEncounterFixture('report').then(
        value => {
          if (active) setReport(JSON.stringify(value));
        },
        () => {
          if (active) setReport('fixture-read-failed');
        },
      );
    }, 200);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [ready]);

  async function command(action: string) {
    try {
      await fixture.selectedEncounterFixture(action);
      setControl(action);
    } catch {
      setControl('fixture-control-failed');
    }
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.screen}>
        <AppText testID="selected-encounter-native-setup">{setup}</AppText>
        <AppText testID="selected-encounter-native-report">{report}</AppText>
        <AppText testID="selected-encounter-native-control">{control}</AppText>
        {ready && detail ? (
          <SelectedEncounterDetailFixture
            base={sourceId}
            release={() => command('release')}
          />
        ) : ready ? (
          <View>
            <AppButton
              title="Hold"
              testID="selected-encounter-native-hold"
              onPress={() => command('hold')}
            />
            <AppButton
              title="Release"
              testID="selected-encounter-native-release"
              onPress={() => command('release')}
            />
            <AppButton
              title="Revoke"
              testID="selected-encounter-native-revoke"
              onPress={() => command('revoke-on-arm')}
            />
            <AppButton
              title="Reset panel"
              testID="selected-encounter-native-reset-panel"
              onPress={() => {
                setControl('reset-panel');
                setPanelRevision(value => value + 1);
              }}
            />
            <EncounterReviewPanel
              key={panelRevision}
              sourceId={sourceId}
              disabled={false}
              onInteractionChange={noInteraction}
            />
          </View>
        ) : null}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1 } });
