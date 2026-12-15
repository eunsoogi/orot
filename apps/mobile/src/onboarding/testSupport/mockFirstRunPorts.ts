jest.mock('../../assistantAppearance/appearanceStore', () => ({
  appearanceStore: { load: jest.fn(), save: jest.fn(), clear: jest.fn() },
}));
jest.mock('../recordSyncOnboardingPort', () => ({
  ...jest.requireActual('../recordSyncOnboardingPort'),
  recordSyncOnboardingPort: jest.requireActual(
    '../testSupport/onboardingPortMock',
  ).mockOnboardingPort,
}));
jest.mock(
  '../../layout/SafeAreaLayout',
  () =>
    ({ children }: { children: React.ReactNode }) =>
      children,
);
export {};
