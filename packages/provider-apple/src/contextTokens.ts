import type { NativeContextTokenCounter } from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from './provider';
import type { AppleFoundationModelsNativeBridge } from './types';

/** The on-device route only. Private Cloud Compute and Recap never count natively;
 * a counter that fails leaves the caller on the shared estimate. */
export class AppleOnDeviceFoundationModelsProvider extends AppleFoundationModelsProvider {
  constructor(
    native: AppleFoundationModelsNativeBridge,
    readonly contextTokenCounter: NativeContextTokenCounter,
  ) {
    super(native, 'on-device');
  }
}
