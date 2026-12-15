jest.mock('../dietPrompts', () => ({
  ...require('./mealPromptMocks').mealPromptMocks(),
  askToRetrySave: jest.fn(async () => false),
}));
export {};
