export function visitQuestionOperationsMock(options: { withSave: boolean }) {
  return {
    defaultVisitQuestionRouteOperations: {
      loadAppointment: jest.fn(),
      generate: jest.fn(),
      ...(options.withSave ? { save: jest.fn() } : {}),
    },
  };
}
