import { calendarDecisionsModel } from '@orot/provider-openai';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { createMealPhotoDecisionsOption } from '../calendarDecisions/mealPhotoDecisionsAdapter';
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
      .mockImplementation(value => value === revision);
    jest.spyOn(apiCredentialMutation, 'capture').mockReturnValue(() => true);
    jest
      .spyOn(voiceSettingsStore, 'loadMenuResponsesCatalog')
      .mockResolvedValue(['gpt-6.2-sol']);
    const diet = createMealPhotoDecisionsOption(
      calendarDecisionsModel,
      revision,
    );
    if (!diet) throw new Error('Missing legitimate Diet Decisions option.');
    const menu = await loadMenuResponsesOptions({ connected: true, revision });
    expect(menu).toHaveLength(1);
    const conversation = await loadConversationResponsesOptions({
      connected: true,
      revision,
    });
    expect(conversation).toHaveLength(1);
    return [diet, ...menu, ...conversation];
  } finally {
    restoreResponses();
    restoreDecisions();
  }
}
