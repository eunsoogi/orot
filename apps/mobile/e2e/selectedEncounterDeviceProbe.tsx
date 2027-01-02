import { useEffect, useState } from 'react';
import { NativeModules, StyleSheet, View } from 'react-native';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
} from '../src/navigation/MeasuredNavigationSurface';
import { saveModelSettingsConsent } from '../src/agent/execution/saveModelSettingsConsent';
import { settingsConsentRecipient } from '../src/agent/execution/settingsConsentRecipient';
import { EncounterReviewPanel } from '../src/encounterReview/EncounterReviewPanel';
import { AppButton } from '../src/layout/AppButton';
import { AppText } from '../src/layout/AppText';
import { providerSelectionStore } from '../src/providers/selection/keychainSelectionStore';
import { openLocalStorage } from '../src/storage/secureDatabase';
import {
  prepareAppleProtectedReview,
  verifyAppleProtectedRead,
} from './selectedEncounterAppleReviewFixture';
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
  const appleReview =
    settings.OROT_SELECTED_ENCOUNTER_APPLE_REVIEW === 'YES' ||
    settings.OROT_SELECTED_ENCOUNTER_APPLE_REVIEW === true;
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
    const prepare = appleReview
      ? prepareAppleProtectedReview(sourceId)
      : provision(sourceId, detail);
    prepare.then(outcome => {
      setReady(outcome === 'ready');
      setSetup(outcome);
    });
  }, [sourceId, token, detail, appleRead, appleReview]);

  // Count-only polling starts after setup and stays on the opt-in probe.
  useEffect(() => {
    if (!ready || appleReview) return;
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
  }, [ready, appleReview]);

  async function command(action: string) {
    try {
      await fixture.selectedEncounterFixture(action);
      setControl(action);
    } catch {
      setControl('fixture-control-failed');
    }
  }

  return (
    <MeasuredLocalLayout>
      <MeasuredSurfaceContent style={styles.screen}>
        <AppText testID="selected-encounter-native-setup">{setup}</AppText>
        <AppText testID="selected-encounter-native-report">{report}</AppText>
        <AppText testID="selected-encounter-native-control">{control}</AppText>
        {ready && (detail || appleReview) ? (
          <SelectedEncounterDetailFixture
            base={sourceId}
            sourceCount={appleReview ? 9 : 65}
            release={appleReview ? undefined : () => command('release')}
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
      </MeasuredSurfaceContent>
    </MeasuredLocalLayout>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1 } });
