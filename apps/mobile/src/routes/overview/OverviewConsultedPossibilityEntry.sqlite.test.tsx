import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/readOnlyKeychain';
import { installNativeModule } from '../../../test-support/installNativeModule';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { APPLE_PCC_MODEL_ID } from '../../providers/selection/privateCloudCompute';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import * as build from '../../aiFeatures/integration/consultedPossibilityBuild';
import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  healthContextFixture,
  window,
} from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { applePrivateCloudComputeProvider } from '../../providers/apple';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { freshRoutedPossibilityVersion } from '../../ragConversation/routedPossibilityVersions';
import { routedOverviewOwnedReadVersion } from '../../ragConversation/routedPossibilityExperimentOwners';
import type {
  runRagConversationTurn,
  RagConversationObserver,
} from '../../ragConversation/service';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import {
  installProtection,
  now,
  openFixture,
} from './testSupport/overviewPossibilityFixture';
import { expectOverviewHistoryAction } from './testSupport/overviewConsultedEntryCoverage';
type Send = ConversationScreenProps['onSend'];
const lease = { id: 'selected', version: 0 };
test.each([
  'default',
  'tap',
  'no-period-resolver',
  'substituted-question',
  'diagnostics',
  'apple-4k',
  'pcc',
  'remote',
  'cloned-entry',
  'restored-entry',
  'unowned-shortcut',
  'ordinary-text',
  'replay',
  'prior-dialogue',
  'existing-action',
  'stock-history-port',
  'selection-retired',
  'lease-retired',
] as const)(
  'only an owned Overview tap activates the native 8K report experiment: %s',
  async mode => {
    const f = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    // Verify rollback explicitly on both staged and activated builds. The
    // real eligible entry and all owner/route negatives use the enabled branch.
    const enable = jest
      .spyOn(build, 'consultedPossibilityBuildEnabled')
      .mockReturnValue(mode !== 'default' && mode !== 'existing-action');
    installProtection();
    const restoreNative = installNativeModule('OrotProviderDiagnostics', {
      enabled: mode === 'diagnostics',
      report: jest.fn(),
    });
    const { sessionOptions, Screen, storage } = await openFixture(f);
    const option = createAppleSelectionOption(
      'available',
      mode === 'apple-4k' ? 4096 : 8192,
      true,
    );
    const other = new InMemoryFakeLanguageModelProvider({
      capabilities: { processing: 'remote' },
    });
    const provider =
      mode === 'pcc'
        ? applePrivateCloudComputeProvider
        : mode === 'remote'
          ? other
          : option.provider;
    const remote = provider !== option.provider;
    const modelId =
      mode === 'pcc'
        ? APPLE_PCC_MODEL_ID
        : remote
          ? 'synthetic-remote-model'
          : option.modelId;
    const model = { modelId, providerId: provider.id };
    const store = createConversationSessions({
      ...sessionOptions(),
      continuousSession: async () => ({
        id: 'selected',
        version: 0,
        updatedAt: now,
        model,
      }),
    });
    let selectionCurrent = true;
    let unmount: (() => Promise<void>) | undefined;
    let submitted: Parameters<Send> | undefined;
    let settle: ReturnType<Send> | undefined;
    const versions: string[] = [];
    const unmarkedVersions: string[] = [];
    const saveConversationHistory = jest.fn(async () => 'not-written');
    const stockHistoryPort =
      mode === 'existing-action' || mode === 'stock-history-port';
    const useFinalRunner = jest.fn<
      ReturnType<typeof runRagConversationTurn>,
      Parameters<typeof runRagConversationTurn>
    >(async options => {
      await expectOverviewHistoryAction(mode, options.workflow);
      const legacy = freshRoutedPossibilityVersion('82', { ...options });
      unmarkedVersions.push(legacy);
      versions.push(freshRoutedPossibilityVersion('82', options));
      expect(freshRoutedPossibilityVersion('82', options)).toBe(legacy);
      return { status: 'failure', kind: 'retrieval_failed' };
    });
    const externalSearch = jest.fn();
    const send = createRagConversationService({
      selectedAi: async () => ({
        status: 'ready',
        provider,
        modelId,
        option: {
          ...option,
          provider,
          modelId,
          privacyBoundary: remote ? 'selected-context-remote' : 'on-device',
        },
        selection: model,
        recipient: remote ? 'synthetic-not-used' : 'on-device',
        remoteProcessing: remote,
        onDeviceSelectionWitness: {
          isCurrent: () => selectionCurrent,
          subscribe: () => () => {},
        },
      }),
      consent: { authorize: async () => 'renewal_required' },
      queryConsent: { authorize: async () => 'denied' },
      externalEvidence: { search: externalSearch },
      loadLocalData: async () => {
        if (mode === 'selection-retired') selectionCurrent = false;
        if (mode === 'lease-retired') AppState.currentState = 'background';
        return {
          ...localData([]).data,
          readHealthContext: f.read,
          ...(mode !== 'no-period-resolver' && {
            resolveHealthContextWindow: async () => window,
          }),
          openConversationArtifactStorage: async () => storage,
          ...(stockHistoryPort ? { saveConversationHistory } : {}),
        };
      },
      registry: f.registry,
      ragRunner: useFinalRunner,
    });
    const submit: Send = (question, history, signal, observer, entry) => {
      let scoped: RagConversationObserver | undefined = observer;
      if (mode === 'diagnostics')
        scoped = { ...observer, onProviderReceipt: jest.fn() };
      submitted = [question, history, signal, scoped, entry];
      settle = send(
        mode === 'substituted-question'
          ? 'Synthetic authored follow-up'
          : question,
        mode === 'prior-dialogue'
          ? [{ role: 'user', content: 'Synthetic previous turn' }]
          : history,
        signal,
        scoped,
        mode === 'cloned-entry' && entry ? { ...entry } : entry,
      );
      return settle;
    };
    try {
      await store.attachExisting(lease.id, lease.version, now);
      if (
        ['unowned-shortcut', 'restored-entry', 'ordinary-text'].includes(mode)
      ) {
        await send(
          conversationIntentRequests.possibilities,
          [],
          new AbortController().signal,
          { inputOrigin: mode === 'ordinary-text' ? 'composer' : 'shortcut' },
          mode === 'ordinary-text'
            ? undefined
            : {
                intent: 'possibilities',
                entryKey:
                  mode === 'restored-entry'
                    ? 'restored'
                    : 'conversation-choice:1',
              },
        );
      } else {
        ({ unmount } = await render(<Screen store={store} send={submit} />));
        await fireEvent.press(
          await screen.findByTestId('overview-create-possibility'),
        );
        await waitFor(() => expect(submitted).toBeDefined());
        await act(async () => {
          const result = await settle;
          if (mode === 'selection-retired' || mode === 'lease-retired')
            expect(result).toMatchObject({
              status: 'failure',
              kind: 'cancelled',
            });
        });
        expect(submitted?.[3]?.retentionRequestId).toBeTruthy();
        expect(submitted?.[3]?.retentionSession).toEqual(lease);
        if (mode === 'replay') await send(...submitted!);
      }
      const enabled = [
        'tap',
        'diagnostics',
        'replay',
        'stock-history-port',
      ].includes(mode);
      expect(versions).toEqual(
        mode === 'selection-retired' || mode === 'lease-retired'
          ? []
          : mode === 'replay'
            ? [routedOverviewOwnedReadVersion, unmarkedVersions[1]]
            : [enabled ? routedOverviewOwnedReadVersion : unmarkedVersions[0]],
      );
      expect(externalSearch).not.toHaveBeenCalled();
      if (stockHistoryPort)
        expect(saveConversationHistory).not.toHaveBeenCalled();
    } finally {
      await unmount?.();
      store.dispose();
      restoreNative();
      enable.mockRestore();
      AppState.currentState = previous;
      f.close();
    }
  },
);
