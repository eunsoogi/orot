jest.mock('../../src/providers/selection/options', () => {
  const actual = jest.requireActual('../../src/providers/selection/options');
  return {
    ...actual,
    loadAppleSelectionOption: jest.fn(async () =>
      actual.createAppleSelectionOption('available', 4096),
    ),
  };
});
export {};
