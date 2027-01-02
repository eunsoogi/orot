import { calendarCapableOptions } from '../../../calendarModelSettings/calendarCapableOptions';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import type { ProviderSelectionOption } from '../../selection/types';

// The registry value is the only gate: when it says "unsupported", no vendor id or
// display name (however it is spelled in code) may bring a model back.
jest.mock('../apiKeyProviderRegistry', () => ({
  ...jest.requireActual('../apiKeyProviderRegistry'),
  providerSupportsApiKeyFeature: jest.fn(() => false),
}));

const option = (id: string, displayName: string): ProviderSelectionOption => ({
  provider: { id, displayName } as never,
  modelId: 'synthetic-model',
  displayName: 'Synthetic model',
  privacyBoundary: 'selected-context-remote',
  availability: { status: 'available' },
});

it('filters calendar options only by the registry feature value', () => {
  const options = apiKeyProviders.flatMap(descriptor => [
    option(descriptor.id, descriptor.displayName),
    ...['Claude', 'Gemini'].map(name => option(descriptor.id, name)),
    option(descriptor.id, descriptor.recipient),
    option(`${descriptor.id}-other`, descriptor.displayName),
  ]);
  expect(options.length).toBeGreaterThan(0);
  expect(calendarCapableOptions(options)).toEqual([]);
});
