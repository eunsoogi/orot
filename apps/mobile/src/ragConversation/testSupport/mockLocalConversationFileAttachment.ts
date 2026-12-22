import './mockConversationFilePicker';
import './mockSelectedFileAuthorization';

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(),
}));
