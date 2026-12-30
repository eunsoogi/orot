import '../src/agent/polyfills';
import 'react-native-get-random-values';
import { useEffect, useState } from 'react';
import { AppRegistry, NativeModules, Text } from 'react-native';
import App from '../App';
import { name as appName } from '../app.json';
import { openLocalStorage } from '../src/storage/secureDatabase';
import { prepareSavedDocumentNavigation } from './savedDocumentNavigationFixture';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { prepareMedicalDocumentPhotoAppearance } from './medicalDocumentPhotoAppearanceFixture';

async function prepareSentPhotoProvider(
  settings: Record<string, unknown> | undefined,
) {
  const sent = settings?.OROT_TEST_SENT_PHOTO;
  const diet = settings?.OROT_TEST_DAY_PHOTO;
  if (sent === undefined && diet === undefined) return;
  if (
    (sent !== 'synthetic' || diet !== undefined) &&
    (diet !== 'synthetic' || sent !== undefined)
  )
    throw new Error('Expected one explicit synthetic photo fixture.');
  if (
    !settings ||
    settings.OROT_TEST_PROFILE !== 'core' ||
    settings.OROT_E2E_PROBE !== 'medical-document-import' ||
    settings.OROT_TEST_ASSISTANT_APPEARANCE !== 'synthetic' ||
    !NativeModules.OrotTestControl
  )
    throw new Error(
      'Sent photo fixture requires the verified Simulator entry.',
    );
  if (
    diet === 'synthetic' &&
    (typeof settings.OROT_TEST_DAY_PHOTO_SESSION !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(
        settings.OROT_TEST_DAY_PHOTO_SESSION,
      ))
  )
    throw new Error('Day photo fixture requires its owned test invocation.');
  // Seed only the isolated synthetic account. Settings must choose the model and grant consent.
  const fixture = NativeModules.OpenAIProviderModule;
  const result = await fixture?.prepareSyntheticFixture?.('completed');
  if (typeof result?.issuedClientID !== 'string' || !result.issuedClientID)
    throw new Error('Synthetic photo account is unavailable.');
}

/** Keeps the real Records route and repository active for the system-picker import journey. */
function MedicalDocumentImportProbeEntry() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    let active = true;
    const manager = NativeModules.SettingsManager as
      | {
          settings?: Record<string, unknown>;
          getConstants?: () => { settings?: Record<string, unknown> };
        }
      | undefined;
    const settings = manager?.settings ?? manager?.getConstants?.().settings;
    // A failed prerequisite must not mount normal routes or pretend onboarding was committed.
    prepareSentPhotoProvider(settings)
      .then(() =>
        prepareMedicalDocumentPhotoAppearance(settings, appearanceStore),
      )
      .then(() => prepareSavedDocumentNavigation(settings, openLocalStorage))
      .then(
        () => {
          if (active) setState('ready');
        },
        () => {
          if (active) setState('error');
        },
      );
    return () => {
      active = false;
    };
  }, []);
  if (state === 'error')
    return (
      <Text testID="medical-document-fixture-state">
        Photo journey appearance setup failed
      </Text>
    );
  return state === 'ready' ? <App /> : null;
}

const manager = NativeModules.SettingsManager;
const settings = manager?.settings ?? manager?.getConstants?.().settings;
if (settings?.OROT_TEST_OVERVIEW_HISTORY_HYDRATION !== undefined)
  AppRegistry.registerComponent(
    appName,
    () =>
      (
        require('./overviewHistoryHydrationFixture') as typeof import('./overviewHistoryHydrationFixture')
      ).OverviewHistoryHydrationProbeEntry,
  );
else
  AppRegistry.registerComponent(appName, () => MedicalDocumentImportProbeEntry);
