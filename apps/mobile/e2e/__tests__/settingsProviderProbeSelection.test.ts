import { registerCapabilityTestEntry } from '../capabilityTestEntry';
import { registerSettingsProviderLayoutProbe } from '../settingsProviderLayoutProbeEntry';

jest.mock('../settingsProviderLayoutProbeEntry', () => ({
  registerSettingsProviderLayoutProbe: jest.fn(),
}));

test('registers the standard, contextual React rail and synthetic Voice catalog as separate fixtures', () => {
  const register = jest.mocked(registerSettingsProviderLayoutProbe);
  expect(registerCapabilityTestEntry('settings-provider-layout')).toBe(true);
  expect(
    registerCapabilityTestEntry('settings-provider-layout', {
      OROT_TEST_REACT_NAVIGATION_RAIL: 'YES',
    }),
  ).toBe(true);
  expect(
    registerCapabilityTestEntry('settings-voice-catalog', {
      OROT_TEST_REACT_NAVIGATION_RAIL: true,
    }),
  ).toBe(true);
  expect(register.mock.calls).toEqual([
    ['standard'],
    ['react-rail'],
    ['voice-catalog'],
  ]);
});
