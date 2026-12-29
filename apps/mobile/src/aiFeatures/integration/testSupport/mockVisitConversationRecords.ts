/** The two inputs of Visit Questions that need a grant or an image model.
 * Import this before the scene. */
jest.mock('../../../agent/execution/SettingsConsentReadServices', () => ({
  productionSettingsConsentReadServices: {},
}));
jest.mock('../../../healthEvidence/conversationPhotoAnalysis', () =>
  require('./visitConversationReadPorts').describedSentPhotos(),
);
jest.mock('../../../healthEvidence/mealRecordEvidence', () =>
  require('./visitConversationReadPorts').grantedMealRecords(),
);
export {};
