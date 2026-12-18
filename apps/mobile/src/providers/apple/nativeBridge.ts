import { isRecapTransformation } from './recapRequest';
import { optionalNativeModule } from '../../native/requireNativeModule';
import { NativeEventEmitter } from 'react-native';
import type { LanguageModelResponse } from '@orot/model-runtime';
import type {
  AppleFoundationModelsNativeBridge,
  AppleModelAvailability,
  AppleNativeStreamPacket,
} from '@orot/provider-apple';
import type { AppleNativeRequest } from './schema';
import type { AppleImageRequest, AppleImageRoute } from './imageInput';
import {
  takeDailyAppleRequest,
  isDailyAppleRequest,
} from './dailyRequestBinding';
import { takeAppleEncounterPage } from './encounterPageBinding';
import type { AppleTranscriptReceipt } from '../../encounterReview/appleTranscriptRevisionLease';
import {
  serializeAppleRequest,
  serializeAppleRecapRequest,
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
  retireToolCallback?(requestId: string, callId: string): Promise<unknown>;
  getImageInputSupport?(route: AppleImageRoute): Promise<string>;
  analyzeImages?(request: AppleImageRequest, id: string): Promise<unknown>;
  countTokens?(pieces: readonly object[]): Promise<readonly number[]>;
}
/** Photo and token-count calls; each calling file owns its own admission. */
export const appleFoundationModelsNative = () => nativeModule;
interface NativeAppleEvent {
  readonly requestId: string;
  readonly packet: AppleNativeStreamPacket;
}

const nativeModule = optionalNativeModule<NativeAppleModule>(
  'AppleFoundationModelsModule',
);
const emitter = nativeModule ? new NativeEventEmitter(nativeModule) : undefined;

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
          serializeAppleRequest(request),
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
/** This bridge is scoped to Recap and never exposes a streaming or tool path. */
export const appleRecapNativeBridge: AppleFoundationModelsNativeBridge = {
  getAvailability: () => appleFoundationModelsNativeBridge.getAvailability(),
  async generate(request, requestId) {
    if (!nativeModule || isDailyAppleRequest(request))
      throw bridgeUnavailable();
    return nativeModule.generate(
      serializeAppleRecapRequest(request),
      requestId,
    );
  },
  stream() {
    throw new Error('Recap transformation does not stream.');
  },
  cancel: requestId => appleFoundationModelsNativeBridge.cancel(requestId),
};
async function* createNativeStream(
  request: AppleNativeRequest,
  requestId: string,
  cancelGeneration = () => nativeModule?.cancel(requestId),
): AsyncIterable<AppleNativeStreamPacket> {
  if (!nativeModule || !emitter) {
    yield {
      type: 'error',
      code: 'NATIVE_MODULE_UNAVAILABLE',
      message: 'Apple Foundation Models native bridge is not registered.',
    };
    return;
  }

  const packets: AppleNativeStreamPacket[] = [];
  let wake: (() => void) | undefined;
  let terminal = false;
  const subscription = emitter.addListener(
    'AppleFoundationModelsEvent',
    (...args: readonly Object[]) => {
      const event = args[0] as unknown as NativeAppleEvent | undefined;
      if (!event || event.requestId !== requestId || !isPacket(event.packet))
        return;
      packets.push(event.packet);
      wake?.();
      wake = undefined;
    },
  );

  try {
    nativeModule.startStream(request, requestId);
    while (!terminal) {
      if (packets.length === 0) {
        await new Promise<void>(resolve => {
          wake = resolve;
        });
      }
      const packet = packets.shift();
      if (!packet) continue;
      terminal =
        packet.type === 'completed' ||
        packet.type === 'cancelled' ||
        packet.type === 'error';
      yield packet;
    }
  } finally {
    subscription.remove();
    if (!terminal) cancelGeneration();
  }
}
async function* singleError(
  error: unknown,
): AsyncIterable<AppleNativeStreamPacket> {
  const value = error as { code?: unknown; message?: unknown };
  yield {
    type: 'error',
    code: typeof value?.code === 'string' ? value.code : 'INVALID_REQUEST',
    message:
      typeof value?.message === 'string'
        ? value.message
        : 'Apple model request is invalid.',
  };
}
function isPacket(value: unknown): value is AppleNativeStreamPacket {
  if (!value || typeof value !== 'object') return false;
  const packet = value as Record<string, unknown>;
  if (packet.type === 'snapshot') return typeof packet.text === 'string';
  if (packet.type === 'completed') return Boolean(packet.response);
  if (packet.type === 'cancelled') return true;
  return (
    packet.type === 'error' &&
    typeof packet.code === 'string' &&
    typeof packet.message === 'string'
  );
}

function bridgeUnavailable(): Error {
  return Object.assign(
    new Error('Apple Foundation Models native bridge is not registered.'),
    { code: 'NATIVE_MODULE_UNAVAILABLE' },
  );
}
