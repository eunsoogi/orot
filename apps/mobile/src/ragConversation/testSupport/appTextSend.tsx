import { providerSuccess } from '@orot/model-runtime';
import { act, screen } from '@testing-library/react-native';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import {
  apple,
  localData,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { nativeChatGPTSelectionServices } from '../../providers/selection/chatGPTServices';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { requiresPlanAccount } from '../../providers/selection/savedPlanAccount';
import { runRagConversationTurn } from '../service';
import { unsentMessageScreen } from './unsentMessageScreen';

export const models = {
  'on-device': { id: apple.provider.id, modelId: apple.modelId },
  external: { id: 'synthetic-external', modelId: 'synthetic-large' },
  account: { id: 'chatgpt-plan:acct:first', modelId: 'first' },
};
export type Model = keyof typeof models;
export const stages = [
  'its question is saved',
  'the model is checked',
  'device data is read',
] as const;
export type Stage =
  (typeof stages)[number] | 'consent is checked' | 'the model answers';

const answer = JSON.stringify({
  type: 'result',
  value: {
    answerKind: 'conversation',
    answer: 'Synthetic model answer',
    a2uiFrames: [],
  },
  citations: [],
});

/** The Conversation screen with the app's own text sender and selection route.
 * Only the saved choice, the account answer and the model are synthetic. */
export async function appTextSend(first: Model, stage?: Stage) {
  let chosen = first;
  let epoch = 0;
  let holding = false;
  let arrived = false;
  let dataFails = false;
  let consentDenied = false;
  let selectionGate: (() => Promise<void>) | undefined;
  let release = () => {};
  const gate = new Promise<void>(resolve => (release = resolve));
  const pause = async (at: Stage) => {
    if (!holding || stage !== at) return;
    arrived = true;
    await gate;
  };
  const saved = () => ({
    providerId: models[chosen].id,
    modelId: models[chosen].modelId,
  });
  jest
    .spyOn(providerSelectionStore, 'load')
    .mockImplementation(async () => saved() as never);
  jest
    .spyOn(nativeChatGPTSelectionServices, 'loadAccountSummary')
    .mockResolvedValue({
      issuedClientID: 'acct',
      hasDirectPlanAccess: true,
      requiresSignIn: false,
    } as never);
  /** Each request that reaches a model, by the model that got it. */
  const requests: Model[] = [];
  const selected = async () => {
    await selectionGate?.();
    const model = chosen;
    const { id, modelId } = models[model];
    const provider = {
      ...apple.provider,
      id,
      stream: undefined,
      generate: async () => {
        requests.push(model);
        await pause('the model answers');
        return providerSuccess({
          text: answer,
          finishReason: 'complete' as const,
          toolCalls: [],
        });
      },
    };
    return {
      status: 'ready',
      provider,
      modelId,
      recipient: 'Synthetic recipient',
      remoteProcessing: model !== 'on-device',
      option: { ...apple, provider, modelId },
      selection: { providerId: id, modelId },
    } as never;
  };
  const service = createRagConversationService({
    consent: {
      authorize: async () => {
        await pause('consent is checked');
        return consentDenied ? 'renewal_required' : 'authorized';
      },
    },
    queryConsent: { authorize: async () => 'denied' },
    externalEvidence: { search: async () => ({ status: 'empty' }) } as never,
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
    selectedAi: async () => {
      await pause('the model is checked');
      return selected();
    },
    loadLocalData: async () => {
      await pause('device data is read');
      if (dataFails) throw new Error('Synthetic data failure');
      return {
        ...localData([]).data,
        openConversationArtifactStorage: async () => f.storage,
      };
    },
  });
  const f: Awaited<ReturnType<typeof unsentMessageScreen>> =
    await unsentMessageScreen(undefined, storage =>
      continuousSessionOption(
        selected,
        async () => storage as never,
        () => {
          const started = epoch;
          // As in the app: only an account model may take the fast route.
          return (id, purpose) =>
            requiresPlanAccount(id) || purpose === 'template'
              ? () => epoch === started
              : null;
        },
      ),
    );
  f.send.mockImplementation((question, history, signal, observer) =>
    service(question, history, signal, {
      ...observer,
      suppressContextualOpening: true,
    }),
  );
  const start = f.storage.startRequest.bind(f.storage);
  jest.spyOn(f.storage, 'startRequest').mockImplementation(async (...args) => {
    await pause('its question is saved');
    return start(...args);
  });
  holding = true;
  const redraw = () =>
    act(async () => {
      await screen.rerender(f.renderScreen());
    });
  return {
    ...f,
    requests,
    arrived: () => arrived,
    failData(value: boolean) {
      dataFails = value;
    },
    denyConsent(value: boolean) {
      consentDenied = value;
    },
    /** Controls the next selection lookup inside continuousSessionOption. */
    onSelectionLookup(hook?: () => Promise<void>) {
      selectionGate = hook;
    },
    /** The person saves another model. */
    save(model: Model) {
      chosen = model;
      epoch++;
    },
    release: () =>
      act(async () => {
        holding = false;
        release();
      }),
    async openSettings() {
      f.setForeground(false);
      await redraw();
    },
    async closeSettings(changed = true) {
      if (changed) f.nextRevision();
      f.setForeground(true);
      await redraw();
    },
  };
}
