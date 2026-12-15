import assert from 'node:assert/strict';
import test from 'node:test';
import { selectChecksForPaths } from '../changed-paths-select.mjs';
import { reviewedScreenObservers } from '../reviewed-screen-observers.mjs';
import { observerInventory, observerSignature } from '../screen-lifecycle-observers.mjs';

const screen = 'apps/mobile/src/routes/NewScreen.tsx';
const swift = 'apps/mobile/ios/Navigation/AnotherScene.swift';
const objc = 'apps/mobile/ios/OrotMobile/AnotherView.m';

test('every mobile lifecycle subscription has an explicit review, with no stale exceptions', () => {
  assert.deepEqual(observerInventory(), reviewedScreenObservers);
});

test('new screens, hooks and native observers cannot clear a settled presentation unnoticed', () => {
  for (const [path, code] of [
    [screen, 'AppState.addEventListener("change", () => setItems([]))'],
    [
      screen,
      "import { AppState as phase } from 'react-native'; phase.addEventListener('change', clear)",
    ],
    [screen, "RN.AppState['addEventListener']('change', reset)"],
    [screen, 'subscribeToAppStateChanges(() => closeMenu())'],
    [screen, 'import {subscribeToAppStateChanges as watch} from "./appForeground"; watch(reset)'],
    [screen, 'useAppForegroundTransitions(reload, reset)'],
    [screen, 'const phase = useSyncExternalStore(subscribeToAppStateChanges, snapshot)'],
    [screen, 'const locked = useSyncExternalStore(witness.subscribeToLoss, snapshot)'],
    [screen, 'const watch = witness.subscribeToLoss.bind(witness); watch(clear)'],
    [screen, 'subscribeToAppStateChanges.call(null, reset)'],
    [screen, 'const active = useAppForeground()'],
    [screen, 'import {useAppState as phase} from "@react-native-community/hooks"; phase()'],
    [screen, 'const phase = AppState; phase.addEventListener("change", clear)'],
    [screen, 'const listen = witness.subscribeToLoss; listen(hide)'],
    [screen, 'bridge.subscribe(event => { if(event.kind === "phase") reset() })'],
    [screen, 'witness?.subscribeToLoss(() => setLoaded(false))'],
    [screen, 'const {subscribeToLoss: watch} = witness; watch(clear)'],
    [screen, 'emitter.addListener("ConversationExecutionChanged", hide)'],
    [screen, "DeviceEventEmitter.addListener('appStateDidChange', reload)"],
    [screen, 'conversationExecutionNative()?.subscribe(clear)'],
    [screen, 'native.subscribe(e => { if (e.kind === "protectedData") clear() })'],
    [screen, 'subscribeRetainedAccessLifecycle({onAppStateChange: hide})'],
    [swift, 'func sceneWillResignActive(_ scene: UIScene) { hide() }'],
    [swift, 'publisher(for: UIApplication.protectedDataWillBecomeUnavailableNotification)'],
    [swift, 'onChange(of: scenePhase) { reset() }'],
    [swift, 'publisher(for: UIScene.willDeactivateNotification).sink { _ in clear() }'],
    [swift, 'func applicationProtectedDataWillBecomeUnavailable(_ app: UIApplication) { hide() }'],
    [
      'apps/mobile/ios/FutureFeature/Root.swift',
      'func applicationDidEnterBackground(_ app: UIApplication) { hide() }',
    ],
    [
      objc,
      '[center addObserver:self selector:@selector(clear) name:UIApplicationDidEnterBackgroundNotification object:nil]',
    ],
    [objc, 'UIApplicationProtectedDataDidBecomeAvailable'],
  ]) {
    const signature = observerSignature(path, code);
    assert.ok(signature, code);
    assert.notEqual(signature, reviewedScreenObservers[path.slice('apps/mobile/'.length)], code);
  }
});

test('reading the phase on tap is fine; adding another handler to a known screen is not', () => {
  assert.equal(observerSignature(screen, 'if (AppState.currentState === "active") submit()'), '');
  assert.equal(observerSignature(screen, '// AppState.addEventListener("change", hide)'), '');
  assert.equal(observerSignature(swift, '// UIApplication.willResignActiveNotification'), '');
  assert.equal(
    observerSignature(
      screen,
      'import {AppState as phase} from "react-native"; if (phase.currentState === "active") save()',
    ),
    '',
  );
  const listener = 'subscribeToAppStateChanges(refresh);\n';
  assert.notEqual(
    observerSignature(screen, listener),
    observerSignature(screen, listener.repeat(2)),
  );
  assert.equal(observerSignature(screen.replace('.tsx', '.test.tsx'), listener), '');
});

test('changing just a hook, entry point or native observer runs policy tests', () => {
  for (const path of [
    screen,
    screen.replace('.tsx', '.ts'),
    screen.replace('.tsx', '.js'),
    'apps/mobile/App.tsx',
    'apps/mobile/index.js',
    'apps/mobile/ios/FutureFeature/Root.swift',
    swift,
    objc,
    objc + 'm',
  ]) {
    assert.equal(selectChecksForPaths([path]).policy_tests, true, path);
  }
});
