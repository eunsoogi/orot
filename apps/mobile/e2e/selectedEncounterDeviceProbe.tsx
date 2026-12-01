import type { TranscriptEvidenceSegment } from '@orot/domain';
import { useEffect, useState } from 'react';
import { NativeModules, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { seedSyntheticEncounter } from '../src/agent/encounter/syntheticFixture';
import { saveModelSettingsConsent } from '../src/agent/execution/saveModelSettingsConsent';
import { settingsConsentRecipient } from '../src/agent/execution/settingsConsentRecipient';
import { EncounterReviewPanel } from '../src/encounterReview/EncounterReviewPanel';
import { AppButton } from '../src/layout/AppButton';
import { AppText } from '../src/layout/AppText';
import { providerSelectionStore } from '../src/providers/selection/keychainSelectionStore';
import { openLocalStorage } from '../src/storage/secureDatabase';
import {
  seedSelectedEncounterDetails,
  SelectedEncounterDetailFixture,
} from './selectedEncounterDetailFixture';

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
  if ((await fixture.selectedEncounterFixture(startup)) !== true)
    throw new Error('Fixture requires an empty Simulator installation.');
  const repository = await openLocalStorage();
  if (!(await fixture.hasSelectedEncounterPageIssuer()))
    throw new Error('Canonical issuer unavailable after normal startup.');
  if (detail) await seedSelectedEncounterDetails(repository, sourceId);
  else await seedDispatchProbe(repository, sourceId);
  const { issuedClientID } =
    await accountFixture.prepareSyntheticFixture('completed');
  await accountFixture.restoreSyntheticAccountForSignIn();
  const modelId = 'gpt-synthetic';
  const providerId = `chatgpt-plan:${issuedClientID}:${modelId}`;
  const recipient = settingsConsentRecipient(providerId);
  if (!recipient) throw new Error('Synthetic recipient unavailable.');
  await saveModelSettingsConsent({
    slot: 'conversation',
    selection: { providerId, modelId },
    remote: true,
    recipient,
    store: providerSelectionStore,
    signal: new AbortController().signal,
    isCurrent: () => true,
  });
}

async function seedDispatchProbe(
  repository: Awaited<ReturnType<typeof openLocalStorage>>,
  sourceId: string,
) {
  const time = new Date().toISOString();
  await seedSyntheticEncounter(repository, sourceId, time);
  await repository.transcripts.append(
    Array.from({ length: 8 }, (_, index): TranscriptEvidenceSegment => {
      const segmentOrdinal = index + 1;
      const transcriptId = `${sourceId}:tail:${segmentOrdinal}`;
      return {
        id: transcriptId + ':r1',
        transcriptId,
        recordingSourceId: sourceId,
        segmentOrdinal,
        revision: 1,
        text: '합성 경과를 확인했어요.',
        language: 'ko',
        recordingDurationMs: 3000,
        audioRange: {
          startMs: segmentOrdinal * 200,
          endMs: (segmentOrdinal + 1) * 200,
        },
        effectiveAt: time,
        recordedAt: time,
        ingestedAt: time,
        reviewState: { status: 'unreviewed' },
        provenance: { origin: 'derived', sourceRecordIds: [sourceId] },
      };
    }),
  );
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
    provision(sourceId, detail)
      .then(() => {
        setReady(true);
        setSetup('ready');
      })
      .catch(() => setSetup('fixture-setup-failed'));
  }, [sourceId, token, detail]);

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
