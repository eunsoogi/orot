import { openSavedWebSettingsFixture } from '../../../providers/selection/testSupport/SavedWebSearchRoundTrip.fixture';
import '../../../../test-support/mocks/conversationExecution';
import { fireEvent, screen } from '@testing-library/react-native';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import ProviderSelectionScreen from '../../../providers/selection/ProviderSelectionScreen';
import type { ProviderSelectionScreenProps } from '../../../providers/selection/ProviderSelectionScreenProps';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { verifiedAnthropicSettingsCatalog } from '../../../providers/selection/testSupport/verifiedAnthropicSettingsCatalog';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { conversationSelectedFilePorts } from '../../../ragConversation/conversationSelectedFileAuthorization';
import { AiFeatureSharedNavigationStateProvider } from '../AiFeatureSharedNavigationState';
import {
  confirmModel,
  savedDecisions,
  SettingsOverlay,
  SharedFileConversation,
  type SettingsFixture,
} from '../testSupport/sameModelSettingsOverlayFixture';
import {
  fileClaim,
  fileSecrets,
  storedRows,
} from '../testSupport/savedFileConversationFixture';
import {
  mountFileConversation,
  type MountedFileConversation,
} from '../testSupport/savedFileScreenFixture';
import { fileTurnText } from '../testSupport/selectedFileTurnFixture';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));
jest.mock('../../../ragConversation/ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

// Supply only the synthetic catalog row. The Settings route, selection screen,
// confirmation, saved grant/selection owners and shared publication are real.
const mockChooser = jest.fn();
jest.mock('../../../providers/selection/ProviderSelectionFlow', () => ({
  __esModule: true,
  default: (props: unknown) => mockChooser(props),
}));

type ScreenCallbacks = Pick<
  ProviderSelectionScreenProps,
  | 'onBack'
  | 'onSelectionCommitted'
  | 'onNavigationStateChange'
  | 'navigationRouteKey'
>;

afterEach(() => jest.restoreAllMocks());

test.each(fileTurnModels)(
  'an unchanged approved model keeps the same mounted file answer and exact source: %s',
  kind =>
    withMigratedDatabase(async ({ database }) => {
      let fixture!: SettingsFixture;
      let app: MountedFileConversation | undefined;
      let revision = -1;
      let modelLabel = '';
      try {
        app = await mountFileConversation(
          kind,
          database,
          async file => {
            fixture = openSavedWebSettingsFixture(file.selected);
            const option =
              kind === 'cloud taking documents'
                ? (
                    await verifiedAnthropicSettingsCatalog(
                      fixture,
                      apiKeyProviderDescriptor('anthropic-api')!,
                      file.selected.option.displayName,
                    )
                  ).option
                : file.selected.option;
            modelLabel = option.displayName;
            mockChooser.mockImplementation((callbacks: ScreenCallbacks) => (
              <ProviderSelectionScreen
                {...callbacks}
                presentation="settings-provider"
                options={[option]}
                requirements={{ inputTypes: ['text'], toolCalling: true }}
                selectionStore={providerSelectionStore}
              />
            ));
          },
          {
            filePorts: conversationSelectedFilePorts,
            screen: file => <SharedFileConversation file={file} />,
            render: (content, file) => (
              <AiFeatureSharedNavigationStateProvider
                conversationSessionOptions={file.options}
              >
                <SettingsOverlay
                  fixture={fixture}
                  observeRevision={value => (revision = value)}
                >
                  {content}
                </SettingsOverlay>
              </AiFeatureSharedNavigationStateProvider>
            ),
            beforeAsk: async () => {
              // The first actual approval creates the exact reviewed scope.
              await confirmModel(kind, modelLabel);
              expect(fixture.commit).toHaveBeenCalledTimes(1);
            },
          },
        );
        expect(await app.openSource()).toEqual([fileTurnText]);
        expect(JSON.stringify(screen.toJSON())).toContain(fileClaim);
        const initial = app.session();
        const priorRevision = revision;
        expect(priorRevision).toBe(1);
        const decisions = await savedDecisions(fixture);
        const live = providerSelectionStore.liveWitness();
        const route = await conversationSelectedFilePorts.authorization();
        expect(live?.()).toBe(true);
        expect(route?.current()).toBe(true);
        const grant = route?.selected.remoteProcessing
          ? await conversationSelectedFilePorts.grant(
              route.selected,
              new AbortController().signal,
            )
          : undefined;
        if (route?.selected.remoteProcessing)
          expect(grant?.current()).toBe(true);
        const requests = app.requests.length;

        const repeatedDisclosure = await confirmModel(kind, modelLabel);
        await app.settle();
        const source = screen.queryByTestId('conversation-local-file-source');
        if (source) await fireEvent.press(source);
        await app.settle();
        const detail = screen.queryByTestId(
          'conversation-personal-source-sheet',
        );
        const after = {
          repeatedDisclosure,
          revision,
          selected: await providerSelectionStore.load(),
          decisions: await savedDecisions(fixture),
          live: live?.(),
          route: route?.current(),
          grant: grant?.current(),
          session: app.session().id,
          answer: JSON.stringify(screen.toJSON()).includes(fileClaim),
          source: Boolean(screen.queryByText(fileTurnText)),
          requests: app.requests.length,
        };
        if (detail) await fireEvent(detail, 'requestClose');
        const rows = await storedRows(database);
        for (const secret of fileSecrets('txt'))
          expect(rows).not.toContain(secret);
        expect(after).toEqual({
          repeatedDisclosure: false,
          revision: priorRevision,
          selected: fixture.selection,
          decisions,
          live: true,
          route: true,
          grant: grant ? true : undefined,
          session: initial.id,
          answer: true,
          source: true,
          requests,
        });
      } finally {
        await app?.close();
        fixture?.sql.close();
      }
    }),
);
