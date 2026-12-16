jest.mock('../../generatedReports/readers', () => {
  const actual = jest.requireActual<
    typeof import('../../generatedReports/readers')
  >('../../generatedReports/readers');
  return {
    ...actual,
    openGeneratedReportReader: async () => {
      const {
        openLocalAgentMemoryDatabase,
        isCurrentLocalAgentMemoryDatabase,
      } = jest.requireMock<typeof import('../../storage/secureDatabase')>(
        '../../storage/secureDatabase',
      );
      return actual.createGeneratedReportReader(
        await openLocalAgentMemoryDatabase(),
        undefined,
        isCurrentLocalAgentMemoryDatabase,
      );
    },
  };
});
export {};
