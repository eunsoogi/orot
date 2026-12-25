import { NativeEventEmitter } from 'react-native';
import { requireNativeModule } from '../src/native/requireNativeModule';
import type { WriterStage } from './routeResponsivenessWriter';

interface Observer {
  arm(): void;
  recordWriter(sequence: number, stage: WriterStage): void;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

/** Arm the native observer only for an explicit launch opt-in. Without it the
 * module is not even looked up, so no observer, event or write can start. */
export function startRouteResponsivenessObservation(
  settings: Readonly<Record<string, unknown>>,
  write: (mark: (stage: WriterStage) => void) => void,
  publish: (receipt: string) => void,
): () => void {
  if (settings.OROT_TEST_ROUTE_RESPONSIVENESS !== 'YES') return () => undefined;
  const observer = requireNativeModule<Observer>('OrotRouteResponsiveness');
  const events = new NativeEventEmitter(observer);
  const subscriptions = [
    // One receipt arrives after its action and write have both settled.
    events.addListener('routeReceipt', event =>
      publish((event as { receipt: string }).receipt),
    ),
  ];
  if (settings.OROT_TEST_ROUTE_WRITER === 'YES')
    subscriptions.push(
      events.addListener('routeWriterRequested', event => {
        const { sequence } = event as { sequence: number };
        write(stage => observer.recordWriter(sequence, stage));
      }),
    );
  observer.arm();
  return () => subscriptions.forEach(subscription => subscription.remove());
}
