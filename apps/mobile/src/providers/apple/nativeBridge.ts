import { isRecapTransformation } from './recapRequest';
import { optionalNativeModule } from '../../native/requireNativeModule';
import type { LanguageModelResponse } from '@orot/model-runtime';
import type {
  AppleFoundationModelsNativeBridge,
  AppleModelAvailability,
} from '@orot/provider-apple';
import type { AppleNativeRequest } from './schema';
import { appleNativeStreams, singleError } from './nativeStream';
import type { AppleImageRequest, AppleImageRoute } from './imageInput';
import {
  takeDailyAppleRequest,
  isDailyAppleRequest,
} from './dailyRequestBinding';
import { takeAppleEncounterPage } from './encounterPageBinding';
import type { AppleTranscriptReceipt } from '../../encounterReview/appleTranscriptRevisionLease';
import {
  serializeAppleRequest,
  serializeApplePage,
  serializeAppleRecapTurn,
} from './serializeRequest';

interface NativeAppleModule {
  addListener(eventName: string): void;
  removeListeners(count: number): void;
  dailyProtectionEpoch?(): string;
  getAvailability(): Promise<AppleModelAvailability>;
  getPrivateCloudComputeAvailability?(): Promise<AppleModelAvailability>;
  generate(
    request: AppleNativeRequest,
    requestId: string,
  ): Promise<LanguageModelResponse>;
  generateEncounterPage?(
    request: AppleNativeRequest,
    requestId: string,
    receipt: AppleTranscriptReceipt,
    page: number,
  ): Promise<LanguageModelResponse>;
  startStream(request: AppleNativeRequest, requestId: string): void;
  cancel(requestId: string): void;
  releaseKeptConversation?(): void;
  retireToolCallback?(requestId: string, callId: string): Promise<unknown>;
  getImageInputSupport?(route: AppleImageRoute): Promise<string>;
  analyzeImages?(request: AppleImageRequest, id: string): Promise<unknown>;
  countTokens?(pieces: readonly object[]): Promise<readonly number[]>;
}
/** Photo and token-count calls; each calling file owns its own admission. */
export const appleFoundationModelsNative = () => nativeModule;
const nativeModule = optionalNativeModule<NativeAppleModule>(
  'AppleFoundationModelsModule',
);
const createNativeStream = appleNativeStreams(nativeModule);

export function dailyAppleProtection() {
  const epoch = nativeModule?.dailyProtectionEpoch?.();
  return typeof epoch === 'string' && /^[1-9]\d*$/.test(epoch)
    ? epoch
    : undefined;
}

export const appleFoundationModelsNativeBridge: AppleFoundationModelsNativeBridge =
  {
    async getAvailability() {
      if (!nativeModule) throw bridgeUnavailable();
      return nativeModule.getAvailability();
    },
    async generate(request, requestId, analysisContextWindow) {
      if (isRecapTransformation(request))
        return appleRecapNativeBridge.generate(request, requestId);
      if (!nativeModule) throw bridgeUnavailable();
      const daily = takeDailyAppleRequest(request);
      if (daily === null) throw bridgeUnavailable();
      const page = takeAppleEncounterPage(request);
      if (page === null || (page && daily)) throw bridgeUnavailable();
      if (page) {
        if (
          analysisContextWindow !== undefined ||
          !nativeModule.generateEncounterPage
        )
          throw bridgeUnavailable();
        return nativeModule.generateEncounterPage(
          serializeApplePage(request),
          requestId,
          page.receipt,
          page.index,
        );
      }
      const wire = serializeAppleRequest(request, analysisContextWindow);
      if (daily) {
        if (dailyAppleProtection() !== daily.dailyProtection)
          throw bridgeUnavailable();
        return nativeModule.generate({ ...wire, ...daily }, requestId);
      }
      return nativeModule.generate(wire, requestId);
    },
    stream(request, requestId, window, session, cancelGeneration) {
      try {
        if (isDailyAppleRequest(request)) throw bridgeUnavailable();
        const wire = serializeAppleRequest(request, window, session);
        return createNativeStream(wire, requestId, cancelGeneration);
      } catch (error) {
        return singleError(error);
      }
    },
    cancel: requestId => nativeModule?.cancel(requestId),
    async retireToolCallback(requestId, callId) {
      return nativeModule?.retireToolCallback?.(requestId, callId);
    },
  };
/** Requests already prepared for the kept session of one conversation. */
export const appleKeptConversationTransport = {
  async generate(wire: AppleNativeRequest, requestId: string) {
    if (!nativeModule) throw bridgeUnavailable();
    return nativeModule.generate(wire, requestId);
  },
  stream: createNativeStream,
  release: () => nativeModule?.releaseKeptConversation?.(),
};
/** A distinct bridge binds every request to PCC; no network fallback changes consent. */
export const applePrivateCloudComputeNativeBridge: AppleFoundationModelsNativeBridge =
  {
    async getAvailability() {
      if (!nativeModule?.getPrivateCloudComputeAvailability) {
        return { status: 'unsupportedOS' };
      }
      return nativeModule.getPrivateCloudComputeAvailability();
    },
    async generate(request, requestId) {
      if (!nativeModule || isDailyAppleRequest(request))
        throw bridgeUnavailable();
      return nativeModule.generate(
        {
          ...serializeAppleRequest(request),
          modelRoute: 'private-cloud-compute',
        },
        requestId,
      );
    },
    stream(request, requestId, _window, _session, cancelGeneration) {
      try {
        if (isDailyAppleRequest(request)) throw bridgeUnavailable();
        return createNativeStream(
          {
            ...serializeAppleRequest(request),
            modelRoute: 'private-cloud-compute',
          },
          requestId,
          cancelGeneration,
        );
      } catch (error) {
        return singleError(error);
      }
    },
    cancel: requestId => nativeModule?.cancel(requestId),
  };

/** This bridge is scoped to Recap and never exposes streaming. */
export const appleRecapNativeBridge: AppleFoundationModelsNativeBridge = {
  getAvailability: () => appleFoundationModelsNativeBridge.getAvailability(),
  async generate(request, requestId) {
    if (!nativeModule || isDailyAppleRequest(request))
      throw bridgeUnavailable();
    return nativeModule.generate(serializeAppleRecapTurn(request), requestId);
  },
  stream() {
    throw new Error('Recap transformation does not stream.');
  },
  cancel: requestId => appleFoundationModelsNativeBridge.cancel(requestId),
};
function bridgeUnavailable(): Error {
  return Object.assign(
    new Error('Apple Foundation Models native bridge is not registered.'),
    { code: 'NATIVE_MODULE_UNAVAILABLE' },
  );
}
