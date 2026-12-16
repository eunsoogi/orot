import type { AppleNativeRequest } from '../schema-types';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { installNativeModule } from '../../../../test-support/installNativeModule';

/** A synthetic native module observes routing; this does not execute the PCC service. */
it('routes PCC sends explicitly and keeps local and recap sends local', async () => {
  const response = {
    text: 'Synthetic answer',
    toolCalls: [],
    finishReason: 'complete',
  };
  const native = {
    dailyProtectionEpoch: jest.fn(() => '1'),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getAvailability: jest.fn(async () => ({ status: 'available' })),
    getPrivateCloudComputeAvailability: jest.fn(async () => ({
      status: 'available',
    })),
    generate: jest.fn<Promise<typeof response>, [AppleNativeRequest, string]>(
      async () => response,
    ),
    generateEncounterPage: jest.fn(async () => response),
    startStream: jest.fn(),
    cancel: jest.fn(),
  };
  const restore = installNativeModule('AppleFoundationModelsModule', native);
  try {
    await jest.isolateModulesAsync(async () => {
      const {
        applePrivateCloudComputeNativeBridge: pcc,
        appleFoundationModelsNativeBridge: local,
        appleRecapNativeBridge: recap,
      } = require('../nativeBridge') as typeof import('../nativeBridge');
      const request = {
        messages: [{ role: 'user' as const, content: 'Synthetic input' }],
      };
      await pcc.getAvailability();
      expect(native.getPrivateCloudComputeAvailability).toHaveBeenCalledTimes(
        1,
      );
      expect(native.getAvailability).not.toHaveBeenCalled();
      await pcc.generate(request, 'pcc-request');
      expect(native.generate).toHaveBeenLastCalledWith(
        expect.objectContaining({ modelRoute: 'private-cloud-compute' }),
        'pcc-request',
      );
      await local.generate(request, 'local-request');
      expect(native.generate.mock.calls[1][0]).not.toHaveProperty('modelRoute');
      await recap.generate(request, 'recap-request');
      expect(native.generate.mock.calls[2][0]).toHaveProperty(
        'profile',
        'recap-transformation',
      );
      expect(native.generate.mock.calls[2][0]).not.toHaveProperty('modelRoute');
      const { bindAppleEncounterPage } =
        require('../encounterPageBinding') as typeof import('../encounterPageBinding');
      const receipt = {
        operation: 'synthetic-operation',
        source: 'synthetic-recording',
        owner: 'synthetic-owner',
        revision: 'synthetic-revision',
        protection: 'synthetic-protection',
      };
      bindAppleEncounterPage(request, receipt, 1);
      await expect(local.generate(request, 'protected-page')).resolves.toEqual(
        response,
      );
      expect(native.generateEncounterPage).toHaveBeenCalledWith(
        expect.not.objectContaining({
          receipt,
          modelRoute: 'private-cloud-compute',
        }),
        'protected-page',
        receipt,
        1,
      );
      await expect(local.generate(request, 'replayed-page')).rejects.toThrow(
        'not registered',
      );
      expect(native.generate).toHaveBeenCalledTimes(3);
      const { bindDailyAppleRequest } =
        require('../dailyRequestBinding') as typeof import('../dailyRequestBinding');
      const daily = { ...request };
      bindDailyAppleRequest(daily, 'synthetic-run', '1');
      await expect(pcc.generate(daily, 'wrong-route')).rejects.toThrow();
      await local.generate(daily, 'daily');
      expect(native.generate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          dailyOwner: 'synthetic-run',
          dailyProtection: '1',
          prompt: 'user: Synthetic input',
        }),
        'daily',
      );
      await expect(local.generate(daily, 'replay')).rejects.toThrow();
      const retired = { ...request };
      bindDailyAppleRequest(retired, 'other-run', '1');
      native.dailyProtectionEpoch.mockReturnValue('3');
      await expect(local.generate(retired, 'retired')).rejects.toThrow();
      expect(native.generate).toHaveBeenCalledTimes(4);
      const { DeviceEventEmitter } =
        require('react-native') as typeof import('react-native');
      native.startStream.mockImplementation((_wire, requestId) =>
        DeviceEventEmitter.emit('AppleFoundationModelsEvent', {
          requestId,
          packet: { type: 'snapshot', text: 'synthetic prefix' },
        }),
      );
      const provider = new AppleFoundationModelsProvider(
        pcc,
        'private-cloud-compute',
      );
      const stream = provider.stream(request)[Symbol.asyncIterator]();
      expect((await stream.next()).value).toMatchObject({
        ok: true,
        value: { type: 'text_delta', text: 'synthetic prefix' },
      });
      await stream.return?.();
      expect(native.startStream).toHaveBeenCalledWith(
        expect.objectContaining({ modelRoute: 'private-cloud-compute' }),
        expect.any(String),
      );
      expect(native.cancel.mock.calls).toEqual([
        [native.startStream.mock.calls[0][1]],
      ]);
      pcc.cancel('pcc-request');
      expect(native.cancel).toHaveBeenCalledWith('pcc-request');
    });
  } finally {
    restore();
  }
});
