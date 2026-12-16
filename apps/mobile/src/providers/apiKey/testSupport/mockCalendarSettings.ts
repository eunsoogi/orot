jest.mock('../../../voiceSettings/VoiceSettingsPanel', () => ({
  VoiceSettingsPanel: () => null,
}));
jest.mock(
  '../../../layout/AppButton',
  () =>
    jest.requireActual(
      '../../../calendarModelSettings/testSupport/calendarButtonFixture',
    ).calendarButtonFixture,
);
jest.mock('../../../calendarModelSettings/calendarModelStore', () => ({
  calendarModelStore: {
    ...jest
      .requireActual(
        '../../../agent/execution/testSupport/modelSettingsServiceFixture',
      )
      .modelSettingsSelectionFixture(),
    load: jest.fn(),
    save: jest.fn(),
  },
}));
jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    ...jest
      .requireActual(
        '../../../agent/execution/testSupport/modelSettingsServiceFixture',
      )
      .modelSettingsVoiceFixture(),
    subscribe: jest.fn(() => () => {}),
    accountStatus: jest.fn(),
    discoverModels: jest.fn(),
  },
}));
export {};
