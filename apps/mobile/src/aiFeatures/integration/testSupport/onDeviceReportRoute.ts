import type {
  LanguageModelProvider,
  LanguageModelRequest,
  NativeContextTokenCounter,
} from '@orot/model-runtime';
import * as report from '../selectedAppleReportContext';

const stock = report.selectedAppleReportContext;

/** Treat a synthetic on-device model as the app's own one: its SDK admits
 * every request, so the app's size estimate refuses nothing. A synthetic
 * `measured` window is compared with the given counts, as the SDK's would be. */
export function onDeviceReportRoute<T extends LanguageModelProvider>(
  provider: T,
  measured?: {
    readonly window: number;
    readonly tokens: (request: LanguageModelRequest) => number;
  },
): T {
  const capabilities = {
    ...provider.capabilities,
    processing: 'on-device' as const,
  };
  jest
    .spyOn(report, 'selectedAppleReportContext')
    .mockImplementation(selected =>
      selected.provider.capabilities === capabilities
        ? {
            route: 'on-device',
            ...(measured ? { measuredWindow: measured.window } : {}),
            capabilities,
            providerId: selected.provider.id,
            modelId: selected.modelId,
          }
        : stock(selected),
    );
  if (measured) {
    const contextTokenCounter: NativeContextTokenCounter = {
      requestPieces: request => [
        { kind: 'prompt', text: String(measured.tokens(request)) },
      ],
      countPieces: async pieces =>
        pieces.map(piece => ('text' in piece ? Number(piece.text) : 0)),
    };
    Object.assign(provider, { contextTokenCounter });
  }
  return Object.defineProperty(provider, 'capabilities', {
    value: capabilities,
    enumerable: true,
    configurable: true,
  });
}
