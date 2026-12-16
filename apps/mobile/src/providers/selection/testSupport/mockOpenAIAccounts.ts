jest.mock('../../openai', () => ({
  cancelOpenAISignIn: jest.fn(),
  listOpenAIAccounts: jest.fn(),
  listOpenAIPlanModels: jest.fn(),
  signOutFromOpenAI: jest.fn(),
  signInToOpenAI: jest.fn(),
}));
export {};
