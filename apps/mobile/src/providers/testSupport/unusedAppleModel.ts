import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { createAppleSelectionOption } from '../selection/options';

/** A selectable on-device model for tests in which any model call is an error. */
export function unusedAppleModel() {
  const generate = jest.fn(async () => {
    throw new Error('Unexpected model execution');
  });
  const provider = new AppleFoundationModelsProvider({
    getAvailability: async () => ({ status: 'available' }),
    generate,
    async *stream() {
      throw new Error('Unexpected model execution');
    },
    cancel: jest.fn(),
  });
  const option = { ...createAppleSelectionOption('available', 4096), provider };
  return { generate, provider, option };
}
