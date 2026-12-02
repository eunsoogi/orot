import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { AppRegistry, Text } from 'react-native';
import { name as appName } from '../app.json';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { prepareMedicalDocumentPhotoAppearance } from './medicalDocumentPhotoAppearanceFixture';

/** Wait for the opted-in synthetic appearance to persist before mounting the real app. */
export function EvidenceAppearanceGate({
  settings,
  children,
}: {
  settings: Record<string, unknown>;
  children: ReactNode;
}) {
  const optedIn = settings.OROT_TEST_ASSISTANT_APPEARANCE === 'synthetic';
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(
    optedIn ? 'loading' : 'ready',
  );
  useEffect(() => {
    if (!optedIn) return;
    let active = true;
    prepareMedicalDocumentPhotoAppearance(settings, appearanceStore).then(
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
  }, [optedIn, settings]);
  if (state === 'error') {
    return (
      <Text testID="ai-feature-appearance-seed-error">
        Synthetic appearance preparation failed
      </Text>
    );
  }
  return state === 'ready' ? children : null;
}

/** Keep the original app entry and its launch settings under the same optional gate. */
export function registerEvidenceAppearanceGate(
  settings: Record<string, unknown>,
  Screen: ComponentType,
) {
  AppRegistry.registerComponent(appName, () => () => (
    <EvidenceAppearanceGate settings={settings}>
      <Screen />
    </EvidenceAppearanceGate>
  ));
}
