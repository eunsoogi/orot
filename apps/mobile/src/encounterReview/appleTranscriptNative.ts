import { optionalNativeModule } from '../native/requireNativeModule';
import { NativeEventEmitter } from 'react-native';
import { TranscriptEvidenceSegmentSchema } from '@orot/domain';
import {
  openAppleTranscriptRevisionLease,
  type AppleTranscriptReceipt,
} from './appleTranscriptRevisionLease';

interface AppleNativePages {
  addListener(event: string): void;
  removeListeners(count: number): void;
  open(
    operation: string,
    source: string,
  ): Promise<AppleTranscriptReceipt | null>;
  isCurrent(receipt: AppleTranscriptReceipt): boolean;
  isProtectionCurrent(receipt: AppleTranscriptReceipt): boolean;
  readPage(
    receipt: AppleTranscriptReceipt,
    index: number,
  ): Promise<{
    receipt: AppleTranscriptReceipt;
    page: { segments: unknown[]; done: boolean };
  } | null>;
  retire(operation: string): void;
}

/** Runtime replacement invalidates the previous bridge and its local receipt. */
export function beginAppleTranscriptRevision(
  operation: string,
  source: string,
  signal: AbortSignal,
  operationCurrent: () => boolean,
) {
  const bridge = optionalNativeModule<AppleNativePages>(
    'OrotAppleTranscriptPages',
  );
  const emitter = bridge ? new NativeEventEmitter(bridge) : undefined;
  return openAppleTranscriptRevisionLease({
    operation,
    source,
    signal,
    operationCurrent: () =>
      optionalNativeModule<AppleNativePages>('OrotAppleTranscriptPages') ===
        bridge && operationCurrent(),
    native:
      bridge && emitter
        ? {
            open: (id, selected) => bridge.open(id, selected),
            isCurrent: receipt => bridge.isCurrent(receipt),
            isProtectionCurrent: receipt => bridge.isProtectionCurrent(receipt),
            retire: id => bridge.retire(id),
            subscribeRetired(callback) {
              const subscription = emitter.addListener(
                'AppleTranscriptRetired',
                retiredOperation => {
                  if (typeof retiredOperation === 'string')
                    callback(retiredOperation);
                },
              );
              return () => subscription.remove();
            },
            async readPage(receipt, index) {
              const result = await bridge.readPage(receipt, index);
              if (!result || typeof result.page.done !== 'boolean') return null;
              const segments = result.page.segments.map(value =>
                TranscriptEvidenceSegmentSchema.parse(value),
              );
              if (
                segments.some(value => value.recordingSourceId !== source) ||
                (!segments.length && !result.page.done)
              )
                return null;
              return {
                receipt: result.receipt,
                page: segments.length
                  ? { segments, done: result.page.done }
                  : null,
              };
            },
          }
        : null,
  });
}
