import { agreeOnDisclosureSheet } from '../../../agent/execution/testSupport/consentSheet';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useState, type ReactNode } from 'react';
import { AppButton } from '../../../layout/AppButton';
import { SettingsProviderRoute } from '../../../routes/SettingsProviderRoute';
import type { AppNavigationRoute } from '../../../routes/appNavigationRoute';
import type { NavigationRouteActions } from '../../../navigation/NavigationRouteAdapter';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import type { openSavedWebSettingsFixture } from '../../../providers/selection/testSupport/SavedWebSearchRoundTrip.fixture';
import type { FileConversation } from './savedFileConversationFixture';
import { useAiFeatureSharedNavigationState } from '../AiFeatureSharedNavigationState';
import { resolveSelectedAiProvider } from '../provider';
import { chooseSystemOption } from '../../../layout/testSupport/systemSelectionTestSupport';
import { openFeatureModelChoices } from '../../../routes/testSupport/openFeatureModelChoices';
import type { FileTurnModel } from './selectedFileTurnModels';

export type SettingsFixture = ReturnType<typeof openSavedWebSettingsFixture>;
export function SettingsOverlay({
  children,
  fixture,
  observeRevision,
}: {
  children: ReactNode;
  fixture: SettingsFixture;
  observeRevision: (revision: number) => void;
}) {
  const { state } = useAiFeatureSharedNavigationState();
  observeRevision(state.selectedAiRevision);
  const [open, setOpen] = useState(false);
  const [actions] = useState(
    () =>
      ({
        route: { key: 'fixture-settings', name: 'settings-provider' },
        onBack: async () => setOpen(false),
      }) as unknown as NavigationRouteActions<AppNavigationRoute>,
  );
  return (
    <>
      {children}
      {open ? (
        <SettingsProviderRoute
          actions={actions}
          onSelectionCommitted={fixture.commit}
        />
      ) : (
        <AppButton
          testID="open-same-model-settings"
          title="Synthetic Settings"
          onPress={() => setOpen(true)}
        />
      )}
    </>
  );
}

/** The same explicit Settings action, never a direct store write. */
export async function confirmModel(kind: FileTurnModel, modelLabel: string) {
  await fireEvent.press(screen.getByTestId('open-same-model-settings'));
  const provider = {
    'on-device': 'Apple',
    'cloud taking documents': 'Anthropic API (Messages)',
    'cloud without documents': 'ChatGPT',
  }[kind];
  await openFeatureModelChoices('conversation', provider);
  await chooseSystemOption('conversation-feature-model-model', modelLabel);
  await waitFor(() =>
    expect(screen.getByTestId('provider-selection-confirm')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  await waitFor(() =>
    expect(
      Boolean(
        screen.queryByTestId('inference-disclosure-allow') ||
        screen.queryByTestId('open-same-model-settings'),
      ),
    ).toBe(true),
  );
  const disclosure = screen.queryByTestId('inference-disclosure-allow');
  if (disclosure) await agreeOnDisclosureSheet();
  await screen.findByTestId('open-same-model-settings');
  return Boolean(disclosure);
}

export async function savedDecisions(fixture: SettingsFixture) {
  return {
    authority: await fixture.authority.current(),
    model: await fixture.reloaded.read('conversation'),
    medical: await fixture.reloaded.read('conversation', 'medical-search'),
    web: await fixture.reloaded.read('conversation', 'public-web'),
  };
}

export function SharedFileConversation({ file }: { file: FileConversation }) {
  const { state } = useAiFeatureSharedNavigationState();
  return (
    <ConversationScreen
      onBack={() => {}}
      onOpenSource={() => {}}
      onSend={file.service}
      voiceSelection={{
        revision: state.selectedAiRevision,
        resolve: () => resolveSelectedAiProvider(),
      }}
    />
  );
}
