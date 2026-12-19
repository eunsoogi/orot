import { calendarDecisionsModel } from '@orot/provider-openai';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { createMealPhotoDecisionsOption } from '../calendarDecisions/mealPhotoDecisionsAdapter';
import { readOpenAiDecisionsWitness } from '../calendarDecisions/openAiDecisionsCatalog';
import { loadConversationResponsesOptions } from '../openAiResponses/openAiResponsesConversationOptions';
import { loadMenuResponsesOptions } from '../openAiResponses/openAiResponsesMenuAdapter';

/** Catalog entries only. Neither this fixture nor the option registers a grant. */
export async function featureResponsesProcessingOptions() {
  const restoreDecisions = installNativeModule('CalendarDecisionsTransport', {
    postMealPhotos: jest.fn(),
    cancel: jest.fn(),
  });
  const restoreResponses = installNativeModule('HttpEventStreamModule', {
    start: jest.fn(),
    cancel: jest.fn(),
  });
  try {
    const revision = 17;
    jest
      .spyOn(voiceSettingsStore, 'accountRevisionMatches')
      .mockImplementation((value: number) => value === revision);
    jest.spyOn(apiCredentialMutation, 'capture').mockReturnValue(() => true);
    const model = 'gpt-6.2-sol';
    const ids = [calendarDecisionsModel, model];
    jest
      .spyOn(voiceSettingsStore, 'loadMenuResponsesCatalogProof')
      .mockResolvedValue({
        ids,
        isCurrent: (id: string) => ids.includes(id),
        shutdownDate: () => undefined,
      });
    const catalog = await readOpenAiDecisionsWitness(revision);
    const diet =
      catalog &&
      createMealPhotoDecisionsOption(calendarDecisionsModel, revision, catalog);
    if (!diet) throw new Error('Missing legitimate Diet Decisions option.');
    const menu = await loadMenuResponsesOptions({ connected: true, revision });
    const menuOption = menu.find(option => option.modelId === model);
    const conversation = await loadConversationResponsesOptions({
      connected: true,
      revision,
    });
    const conversationOption = conversation.find(
      option => option.modelId === model,
    );
    if (!menuOption || !conversationOption)
      throw new Error('Missing legitimate Responses option.');
    return [diet, menuOption, conversationOption];
  } finally {
    restoreResponses();
    restoreDecisions();
  }
}
