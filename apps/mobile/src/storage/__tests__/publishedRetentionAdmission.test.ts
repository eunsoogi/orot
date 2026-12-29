import { installConversationExecution } from '../../../test-support/installConversationExecution';
import { publishedRetentionAdmission } from '../publishedRetentionAdmission';

// An `import *` is a copy; the getter below must reach the module the product reads.
const ReactNative: typeof import('react-native') =
  jest.requireActual('react-native');

type PhaseEvent = { readonly app_state: string };

/** React Native's own `AppState` on an iPhone that launched in the background.
 * The native constant keeps the phase of the launch, and phase events arrive
 * only once the JavaScript object exists, which is at its first use. */
function phoneWithUnusedAppState() {
  let phase = 'background';
  let created: typeof ReactNative.AppState | undefined;
  const listeners = new Set<(event: PhaseEvent) => void>();
  const create = () => {
    jest.isolateModules(() => {
      jest.doMock('react-native/Libraries/AppState/NativeAppState', () => ({
        __esModule: true,
        default: {
          getConstants: () => ({ initialAppState: 'background' }),
          getCurrentAppState: (answer: (event: PhaseEvent) => void) =>
            setImmediate(() => answer({ app_state: phase })),
        },
      }));
      jest.doMock(
        'react-native/Libraries/EventEmitter/NativeEventEmitter',
        () => ({
          __esModule: true,
          default: class {
            addListener(_: string, listener: (event: PhaseEvent) => void) {
              listeners.add(listener);
            }
            emit() {}
          },
        }),
      );
      created = jest.requireActual(
        'react-native/Libraries/AppState/AppState',
      ).default;
    });
    jest.dontMock('react-native/Libraries/AppState/NativeAppState');
    jest.dontMock('react-native/Libraries/EventEmitter/NativeEventEmitter');
    return created!;
  };
  const original = Object.getOwnPropertyDescriptor(ReactNative, 'AppState')!;
  Object.defineProperty(ReactNative, 'AppState', {
    configurable: true,
    get: () => created ?? create(),
  });
  return {
    move(next: string) {
      phase = next;
      for (const listener of listeners) listener({ app_state: next });
    },
    restore: () => Object.defineProperty(ReactNative, 'AppState', original),
  };
}

const lock = (available: boolean) =>
  ReactNative.DeviceEventEmitter.emit('ConversationExecutionChanged', {
    kind: 'protectedData',
    available,
  });

let phone: ReturnType<typeof phoneWithUnusedAppState>;
let restoreModule: () => void;
let unlocked: boolean;
beforeEach(() => {
  unlocked = true;
  restoreModule = installConversationExecution(async () => unlocked);
  phone = phoneWithUnusedAppState();
});
afterEach(() => {
  phone.restore();
  restoreModule();
});

test('the first request after a return is admitted when nothing else used AppState', async () => {
  const admit = publishedRetentionAdmission(() => true);
  phone.move('background');
  phone.move('active');
  const admission = await admit();
  expect(admission?.current()).toBe(true);
  phone.move('background');
  expect(admission?.current()).toBe(false);
  expect(await admit()).toBeUndefined();
  admission?.dispose();
});

test('a lock ends the admission for good, and the next request asks again', async () => {
  const admit = publishedRetentionAdmission(() => true);
  phone.move('active');
  const admission = await admit();
  expect(admission?.current()).toBe(true);
  unlocked = false;
  lock(false);
  expect(admission?.current()).toBe(false);
  expect(await admit()).toBeUndefined();
  unlocked = true;
  lock(true);
  expect(admission?.current()).toBe(false);
  const next = await admit();
  expect(next?.current()).toBe(true);
  admission?.dispose();
  next?.dispose();
});

test('a connection that is no longer the published one is not admitted', async () => {
  let owned = true;
  const admit = publishedRetentionAdmission(() => owned);
  phone.move('active');
  const admission = await admit();
  owned = false;
  expect(admission?.current()).toBe(false);
  expect(await admit()).toBeUndefined();
  admission?.dispose();
});
