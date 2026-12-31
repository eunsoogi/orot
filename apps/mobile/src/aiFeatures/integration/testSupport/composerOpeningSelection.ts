import { chatGPTPlanNativeBridge } from '../../../providers/openai';
import * as apiHttp from '../../../providers/apiKey/apiKeyHttp';
import * as nativeStream from '../../../providers/apiKey/nativeApiHttpStream';
import {
  appleFoundationModelsNativeBridge,
  applePrivateCloudComputeNativeBridge,
} from '../../../providers/apple/nativeBridge';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { nativeChatGPTSelectionServices } from '../../../providers/selection/chatGPTServices';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { APPLE_PCC_MODEL_ID } from '../../../providers/selection/privateCloudCompute';
import { connectComposerResponses } from './composerOpeningResponses';
import type { ComposerOpeningTurn } from './composerOpeningRoute';
import { chooseApiModel, connectTextVendor } from './remoteConversationHttp';
import {
  syntheticPlanCatalog,
  syntheticPlanCredential,
} from './syntheticPlanCatalog';

const account = {
  issuedClientID: 'synthetic',
  hasDirectPlanAccess: true,
  requiresSignIn: false,
};
const noKey = async () => {};

/** Save the choice as Settings does and leave the app's own loaders, resolver,
 * selection witness, key owner and adapters in place. Only the account reads,
 * the native bridges and the HTTP endpoints of each turn are synthetic. */
export async function installComposerOpeningSelection(
  current: () => ComposerOpeningTurn,
  appleWindow = 4096,
) {
  const listModels = jest
    .spyOn(nativeChatGPTSelectionServices, 'listModels')
    .mockResolvedValue({ ok: true, value: [] });
  const keep = {
    listModels,
    restore: () => {},
    replaceKey: noKey,
    removeKey: noKey,
    /** Refreshes the catalog of a new key, as Settings does. */
    reconnect: noKey,
  };
  /** A later turn of the same scene always keeps the kind of its first turn. */
  const turn = <K extends ComposerOpeningTurn['kind']>(kind: K) => {
    const live = current();
    if (live.kind !== kind) throw new Error('Unexpected composer model.');
    return live as Extract<ComposerOpeningTurn, { kind: K }>;
  };
  const first = current();
  if (first.kind === 'responses')
    return {
      ...keep,
      ...(await connectComposerResponses(
        () => turn('responses').transport.stream,
      )),
    };
  if (first.kind === 'api-key') {
    const vendor = apiKeyProviderDescriptor(first.transport.provider.id)!;
    jest
      .spyOn(apiHttp, 'fetchApiHttpTransport')
      .mockImplementation((...sent) => turn('api-key').transport.http(...sent));
    jest
      .spyOn(nativeStream, 'nativeApiHttpStreamTransport')
      .mockImplementation((...sent) =>
        turn('api-key').transport.stream(...sent),
      );
    const store = await connectTextVendor(vendor, undefined);
    const { providerId, modelId } = (await store.load())!;
    const key = apiKeyCredentialStore(vendor);
    // A key change alone leaves the saved model choice as it is.
    const replaceKey = async () => {
      await key.saveKey('synthetic-key-new');
    };
    return {
      ...keep,
      selection: { providerId, modelId },
      replaceKey,
      removeKey: async () => {
        await key.removeKey();
      },
      reconnect: async () => {
        await replaceKey();
        await chooseApiModel(vendor, undefined);
      },
    };
  }
  const providerId = first.transport.provider.id;
  if (first.kind === 'plan') {
    const modelId = 'selected-model';
    // Ordinary conversations use a saved catalog receipt, not a live refresh.
    syntheticPlanCredential();
    syntheticPlanCatalog(account.issuedClientID, () => [
      { slug: modelId, displayName: 'Synthetic' },
    ]);
    jest
      .spyOn(nativeChatGPTSelectionServices, 'listAccounts')
      .mockResolvedValue([account]);
    jest
      .spyOn(nativeChatGPTSelectionServices, 'loadAccountSummary')
      .mockResolvedValue(account);
    const listeners = new Set<
      Parameters<typeof chatGPTPlanNativeBridge.subscribe>[0]
    >();
    jest
      .spyOn(chatGPTPlanNativeBridge, 'subscribe')
      .mockImplementation(listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      });
    jest
      .spyOn(chatGPTPlanNativeBridge, 'startResponse')
      .mockImplementation((...sent) => {
        const { bridge } = turn('plan').transport;
        bridge.subscribe(event =>
          listeners.forEach(listener => listener(event)),
        );
        return bridge.startResponse(...sent);
      });
    jest
      .spyOn(chatGPTPlanNativeBridge, 'cancelResponse')
      .mockImplementation(() => {});
    const selection = { providerId, modelId };
    await providerSelectionStore.save(selection);
    return { ...keep, selection };
  }
  const pcc = first.pcc;
  const native = pcc
    ? applePrivateCloudComputeNativeBridge
    : appleFoundationModelsNativeBridge;
  const bridge = () => turn('apple').transport.bridge;
  jest.spyOn(native, 'getAvailability').mockImplementation(async () => ({
    ...(await bridge().getAvailability()),
    // The app offers the on-device model only when it reports its window size.
    ...(pcc ? {} : { contextWindowTokens: appleWindow }),
  }));
  jest
    .spyOn(native, 'generate')
    .mockImplementation((...sent) => bridge().generate(...sent));
  jest
    .spyOn(native, 'stream')
    .mockImplementation((...sent) => bridge().stream(...sent));
  jest
    .spyOn(native, 'cancel')
    .mockImplementation((...sent) => bridge().cancel(...sent));
  const selection = {
    providerId,
    modelId: pcc ? APPLE_PCC_MODEL_ID : APPLE_FOUNDATION_MODEL_SELECTION_ID,
  };
  await providerSelectionStore.save(selection);
  return { ...keep, selection };
}
