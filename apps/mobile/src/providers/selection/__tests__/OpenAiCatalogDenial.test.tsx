import { mockKeychain } from '../../apiKey/testSupport/mockApiKeychain';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { isValidElement } from 'react';
import { calendarDecisionsModel } from '@orot/provider-openai';
import { createVoiceSettingsStore } from '../../../voiceSettings/createVoiceSettingsStore';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { liveModel } from '../../../voiceSettings/liveVoicePreferences';
import { readOpenAiLivePairWitness } from '../../../voiceSettings/openAiLiveCatalog';
import { readOpenAiDecisionsWitness } from '../../calendarDecisions/openAiDecisionsCatalog';
import { loadConversationResponsesOptions } from '../../openAiResponses/openAiResponsesConversationOptions';
import { isConversationResponsesOptionCurrent } from '../../openAiResponses/openAiResponsesCatalogPolicy';
import {
  isMenuResponsesOption,
  loadMenuResponsesOptions,
} from '../../openAiResponses/openAiResponsesMenuAdapter';
import { useOpenAiResponsesCatalog } from '../useOpenAiResponsesCatalog';
import { useVoiceCatalog } from '../../../voiceSettings/useVoiceCatalog';
import { useDietDecisionsPicker } from '../useDietDecisionsCatalog';
import { isMealPhotoDecisionsOption } from '../../calendarDecisions/mealPhotoDecisionsAdapter';

const mockNativeStart = jest.fn();
jest.mock('../../../native/requireNativeModule', () => ({
  optionalNativeModule: (name: string) => {
    if (name === 'HttpEventStreamModule')
      return { start: mockNativeStart, cancel: jest.fn() };
    if (name === 'CalendarDecisionsTransport')
      return { postMealPhotos: mockNativeStart, cancel: jest.fn() };
  },
}));

const service = 'com.orot.mobile.voice-settings.v1';
const catalogService = service + '.meal-menu-model-catalog.v1';
const model = calendarDecisionsModel;
const ids = [model, liveModel, 'gpt-6-sol'];
const reopen = () =>
  createVoiceSettingsStore({
    service,
    beginCredentialMutation: () => () => {},
    beginSettingsMutation: () => () => {},
  });
const response = (status: number, models = ids) =>
  ({
    url: 'https://api.openai.com/v1/models',
    ok: status === 200,
    status,
    json: async () => ({ data: models.map(id => ({ id })) }),
  }) as Response;
const refresh = (signal = new AbortController().signal, current = () => true) =>
  voiceSettingsStore.refreshMenuResponsesCatalog(signal, current);

beforeEach(() => {
  mockKeychain.items.clear();
  jest.clearAllMocks();
});
afterEach(() => jest.restoreAllMocks());

async function start() {
  await voiceSettingsStore.setAccountKey('synthetic-openai-account-a');
  const list = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(response(200));
  await refresh();
  // Failing by default prevents any unintended request or credential transfer.
  list.mockRejectedValue(new Error('Unexpected synthetic catalog call'));
  return list;
}

test.each([200, 401, 403])(
  'retires only withdrawn readiness from accepted OpenAI catalog %i',
  async status => {
    const list = await start();
    const account = await voiceSettingsStore.accountStatus();
    const credential = mockKeychain.items.get(service);
    const mounted = await renderHook(() => ({
      conversation: useOpenAiResponsesCatalog(
        true,
        () => true,
        loadConversationResponsesOptions,
      ),
      menu: useOpenAiResponsesCatalog(
        true,
        () => true,
        loadMenuResponsesOptions,
      ),
      voice: useVoiceCatalog(),
      diet: useDietDecisionsPicker(true, []),
    }));
    const current = () => mounted.result.current;
    await waitFor(() => {
      expect(current().conversation.catalog).not.toHaveLength(0);
      expect(current().menu.catalog).not.toHaveLength(0);
      expect(current().voice.connected).toBe(true);
      expect(current().diet.options.some(isMealPhotoDecisionsOption)).toBe(
        true,
      );
    });
    const priorMenu = current().menu.catalog[0]!;
    const priorDiet = current().diet.options.find(isMealPhotoDecisionsOption)!;
    list.mockResolvedValueOnce(response(200));
    await act(async () => current().voice.refresh());
    expect(isMenuResponsesOption(priorMenu)).toBe(true);
    expect(isMealPhotoDecisionsOption(priorDiet)).toBe(true);
    expect(current().voice.fresh).toBe(true);
    expect(current().voice.ids).toEqual([liveModel]);
    expect(current().voice.toolIds).toContain(model);
    const dietRefresh = current().diet.pickerProps.extraCatalogAction;
    if (!isValidElement<{ onRefresh: () => void }>(dietRefresh))
      throw new Error('Missing synthetic Diet refresh action');
    list.mockResolvedValueOnce(response(200));
    await act(async () => dietRefresh.props.onRefresh());
    await waitFor(() =>
      expect(current().diet.options.some(isMealPhotoDecisionsOption)).toBe(
        true,
      ),
    );
    const dietChoice = current().diet.options.find(isMealPhotoDecisionsOption)!;
    const conversation = (await loadConversationResponsesOptions(account))[0]!;
    const menu = (await loadMenuResponsesOptions(account))[0]!;
    const before = await voiceSettingsStore.loadMenuResponsesCatalogProof(
      account.revision,
    );
    const decisions = await readOpenAiDecisionsWitness(account.revision);
    const pair = await readOpenAiLivePairWitness(
      account.revision,
      liveModel,
      model,
    );
    expect(decisions?.()).toBe(true);
    expect(pair?.()).toBe(true);
    list.mockRejectedValueOnce(new TypeError('synthetic offline'));
    await act(async () => current().conversation.refresh());
    expect(isConversationResponsesOptionCurrent(conversation)).toBe(true);
    expect(isMenuResponsesOption(menu)).toBe(true);
    expect(decisions?.()).toBe(true);
    expect(pair?.()).toBe(true);
    expect(current().voice.fresh).toBe(true);
    expect(current().diet.options).toContain(dietChoice);
    expect(isMealPhotoDecisionsOption(dietChoice)).toBe(true);
    const remaining = status === 200 ? [liveModel, 'gpt-6-sol'] : [];
    list.mockResolvedValueOnce(response(status, remaining));
    await act(async () => current().conversation.refresh());
    const textModels = status === 200 ? ['gpt-6-sol'] : [];
    expect(current().conversation.catalog.map(item => item.modelId)).toEqual(
      textModels,
    );
    expect(current().menu.catalog.map(item => item.modelId)).toEqual(
      textModels,
    );
    expect(before?.isCurrent(model)).toBe(false);
    expect(before?.isCurrent('gpt-6-sol')).toBe(status === 200);
    expect(current().conversation.connected).toBe(true);
    expect(current().menu.connected).toBe(true);
    expect(isConversationResponsesOptionCurrent(conversation)).toBe(false);
    expect(isMenuResponsesOption(menu)).toBe(false);
    expect(decisions?.()).toBe(false);
    expect(pair?.()).toBe(false);
    expect(current().voice.connected).toBe(true);
    expect(current().voice.fresh).toBe(status === 200);
    expect(current().voice.ids).toEqual(status === 200 ? [liveModel] : []);
    expect(current().voice.toolIds).toEqual(textModels);
    expect(current().diet.options).not.toContain(dietChoice);
    expect(isMealPhotoDecisionsOption(dietChoice)).toBe(false);
    expect(current().diet.pickerProps.extraFamily?.id).toBe(
      'calendar-decisions',
    );
    const cold = reopen();
    const retained = await cold.accountStatus();
    expect(retained.connected).toBe(true);
    expect(await cold.loadMenuResponsesCatalog(retained.revision)).toEqual(
      remaining,
    );
    expect(mockKeychain.items.get(service)).toEqual(credential);
    if (status === 200) {
      list.mockResolvedValueOnce(response(200));
      await act(async () => current().conversation.refresh());
      expect(
        current().conversation.catalog.some(item => item.modelId === model),
      ).toBe(true);
      expect(current().menu.catalog.map(item => item.modelId)).toEqual(
        textModels,
      );
      expect(current().voice.toolIds).toEqual(textModels);
      expect(current().diet.options.some(isMealPhotoDecisionsOption)).toBe(
        false,
      );
      expect(before?.isCurrent(model)).toBe(false);
    }
    expect(list).toHaveBeenCalledTimes(status === 200 ? 6 : 5);
    expect(mockNativeStart).not.toHaveBeenCalled();
    await mounted.unmount();
  },
);

test.each(['aborted', 'retired', 'newer', 'replaced'] as const)(
  'does not publish a late denial for a %s refresh',
  async change => {
    const list = await start();
    const arrived = Promise.withResolvers<void>();
    const held = Promise.withResolvers<Response>();
    list.mockImplementationOnce(() => {
      arrived.resolve();
      return held.promise;
    });
    const abort = new AbortController();
    let live = true;
    const late = refresh(abort.signal, () => live).catch(
      (error: unknown) => error,
    );
    await arrived.promise;
    if (change === 'aborted') abort.abort();
    if (change === 'retired') live = false;
    if (change === 'replaced')
      await voiceSettingsStore.setAccountKey('synthetic-openai-account-b');
    if (change === 'newer' || change === 'replaced') {
      list.mockResolvedValueOnce(response(200, ['gpt-6-sol']));
      await refresh();
    }
    held.resolve(response(401));
    expect(await late).toMatchObject({ message: 'access' });
    const cold = reopen();
    expect(await cold.loadMenuResponsesCatalog(0)).toEqual(
      change === 'newer' || change === 'replaced' ? ['gpt-6-sol'] : ids,
    );
    expect(mockNativeStart).not.toHaveBeenCalled();
  },
);

test.each([200, 403])(
  'does not retain revoked catalogue rows if writing OpenAI %i to secure cache fails',
  async status => {
    const list = await start();
    const credential = mockKeychain.items.get(service);
    const { revision } = await voiceSettingsStore.accountStatus();
    const proof =
      await voiceSettingsStore.loadMenuResponsesCatalogProof(revision);
    expect(proof?.isCurrent(model)).toBe(true);
    mockKeychain.module.setGenericPassword.mockRejectedValueOnce(
      new Error('synthetic catalog write failure'),
    );
    list.mockResolvedValueOnce(response(status, ['gpt-6-sol']));
    if (status === 200) await refresh();
    else await expect(refresh()).rejects.toThrow('access');
    expect(proof?.isCurrent(model)).toBe(false);
    expect(mockKeychain.module.resetGenericPassword).toHaveBeenCalledWith({
      service: catalogService,
    });
    expect(mockKeychain.items.get(service)).toEqual(credential);
    expect(await reopen().loadMenuResponsesCatalog(0)).toEqual([]);
  },
);
