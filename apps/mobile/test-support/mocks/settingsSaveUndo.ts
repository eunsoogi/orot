// For screens over mocked stores: `settingsSaveUndo.sqlite.test.tsx` covers the way back.
jest.mock('../../src/agent/execution/settingsSaveUndo', () => ({
  captureSettingsSave: async () => async () => undefined,
}));
export {};
