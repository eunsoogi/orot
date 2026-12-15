jest.mock('./recordsRouteTestProps', () => {
  const actual = jest.requireActual('../testSupport/recordsRouteTestProps');
  return {
    ...actual,
    recordsRouteTestProps: () => ({
      ...actual.recordsRouteTestProps(),
      recordings: [],
    }),
  };
});
export {};
