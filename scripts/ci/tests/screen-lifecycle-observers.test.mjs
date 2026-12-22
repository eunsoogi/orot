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
    [screen, 'subscribeToMemoryWarnings(() => setItems([]))'],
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

test('execution subscriptions stay visible through local adapter bindings', () => {
  const factory = 'const events = conversationExecutionNative();';
  for (const code of [
    `useEffect(() => { ${factory} return events?.subscribe(() => setItems([])); }, []);`,
    `${factory} const other = events; other?.['subscribe'](hide);`,
    `${factory} const {subscribe: listen} = events!; listen(hide);`,
    `${factory} const {subscribe: listen} = events ?? {}; listen?.(hide);`,
    'const events = useMemo(() => conversationExecutionNative(), []); events?.subscribe(clear);',
    'const events = React.useMemo(conversationExecutionNative, []); events?.subscribe(clear);',
    'const {conversationExecutionNative: make} = require("./bridge"); make()?.subscribe(clear);',
    'const events = enabled ? conversationExecutionNative() : null; events?.subscribe(clear);',
    `${factory} const listen = events?.subscribe; useSyncExternalStore(listen, read);`,
    `${factory} useSyncExternalStore(events!.subscribe, read);`,
    `${factory} const subscribe = events!.subscribe.bind(events);`,
    'import {conversationExecutionNative as connect} from "./bridge"; const events = connect(); events?.subscribe(clear);',
    'const connect = conversationExecutionNative; let events; events = connect(); events?.subscribe(clear);',
  ]) {
    assert.equal(observerSignature(screen, code), 'execution', code);
  }
  assert.equal(observerSignature(screen, `${factory} unrelatedStore.subscribe(refresh)`), '');
  assert.equal(observerSignature(screen, `${factory} events?.protectedDataAvailable()`), '');
  const listener = 'events?.subscribe(clear);';
  assert.equal(observerSignature(screen, factory + listener.repeat(2)), 'execution execution');
});

test('a ref holding a native execution adapter still owns its subscriptions', () => {
  const setup = 'const events = useRef(conversationExecutionNative());';
  for (const code of [
    `${setup} useEffect(() => { return events.current?.subscribe(() => setItems([])); }, []);`,
    "const events = React.useRef(conversationExecutionNative()); events['current']?.['subscribe'](reset)",
    'const adapter = conversationExecutionNative(); const events = useRef(adapter); const source = events.current; source?.subscribe(clear)',
    'import { useRef as keep } from "react"; const events = keep(conversationExecutionNative()); const other = events; other.current!.subscribe(clear)',
    `${setup} const { current: source } = events; source?.subscribe(hide);`,
    `${setup} const { subscribe: listen } = events.current!; listen(clear);`,
    `${setup} useSyncExternalStore(events.current!.subscribe, read);`,
    'const events = useRef(null); events.current = conversationExecutionNative(); events.current?.subscribe(clear);',
  ]) {
    assert.equal(observerSignature(screen, code), 'execution', code);
  }
  const listener = 'events.current?.subscribe(hide);';
  assert.equal(observerSignature(screen, setup + listener.repeat(2)), 'execution execution');
  for (const code of [
    'events.current?.isProtectedDataAvailable()',
    'const store = useRef(otherStore); store.current?.subscribe(refresh)',
    'const other = useRef(null); other.current = store; other.current?.subscribe(refresh)',
    'const view = useRef(null); view.current?.focus();',
  ]) {
    assert.equal(observerSignature(screen, setup + code), '', code);
  }
});

test('local ref declarations in different screens keep distinct owners', () => {
  const read =
    'function Read() { const events = useRef(conversationExecutionNative()); return events.current?.isProtectedDataAvailable(); }';
  const other =
    'function Other() { const events = useRef(store); events.current?.subscribe(refresh); }';
  assert.equal(observerSignature(screen, read + other), '');
  const lazy =
    'const events = useRef(null); events.current ??= conversationExecutionNative(); events.current?.subscribe(clear);';
  assert.equal(observerSignature(screen, lazy), 'execution');
  const later =
    'const events = useRef(null); const alias = events; alias.current = conversationExecutionNative(); events.current?.subscribe(clear);';
  assert.equal(observerSignature(screen, later), 'execution');
});

test('state initializers expose an execution adapter only through the state value', () => {
  const listener = 'useEffect(() => events?.subscribe(() => setItems([])), [events]);';
  for (const init of [
    'conversationExecutionNative',
    'conversationExecutionNative()',
    '() => conversationExecutionNative()',
    '() => { return conversationExecutionNative(); }',
    'function make() { return enabled ? conversationExecutionNative() : null; }',
    '() => { const ready = conversationExecutionNative(); return ready; }',
    '() => { if (enabled) return conversationExecutionNative(); return null; }',
  ]) {
    assert.equal(
      observerSignature(screen, `const [events] = useState(${init});` + listener),
      'execution',
      init,
    );
  }
  for (const code of [
    'const [events, setEvents] = React.useState(conversationExecutionNative);',
    'import {useState as keep} from "react"; const [events] = keep(conversationExecutionNative);',
    'const make = () => conversationExecutionNative(); const [events] = useState(make);',
    'function create() { return conversationExecutionNative(); } const [events] = useState(create);',
    'const pair = useState(conversationExecutionNative); const [events] = pair;',
    'const [events] = useState(make); function make() { return conversationExecutionNative(); }',
    'const [events] = React.useState(() => { const e = conversationExecutionNative(); return e; });',
    'const { useState: keep } = React; const [events] = keep(conversationExecutionNative);',
    'const {0: events} = useState(conversationExecutionNative);',
    'const pair = useState(conversationExecutionNative); const events = pair[0];',
    'const events = useState(conversationExecutionNative)[0];',
    'const [current] = useState(conversationExecutionNative); const events = current;',
    'const source = useRef(conversationExecutionNative()); const [events] = useState(() => source.current);',
    'const [state] = useState(conversationExecutionNative); const events = useRef(state).current;',
  ]) {
    assert.equal(observerSignature(screen, code + listener), 'execution', code);
  }
  const read = 'const native = conversationExecutionNative();';
  for (const code of [
    'const [events] = useState(otherStore);',
    'const [events] = React.useState(() => store);',
    'const [, events] = useState(conversationExecutionNative);',
    'const events = useState(conversationExecutionNative)[1];',
    'const [events] = useState(() => { native?.canRead(); return otherStore; });',
    'const [events] = useState(() => { const callback = () => native; return store; });',
  ]) {
    assert.equal(observerSignature(screen, read + code + listener), '', code);
  }
  const selected =
    'const [{subscribe: watch}] = useState(conversationExecutionNative); watch(reset);';
  assert.equal(observerSignature(screen, selected), 'execution');
  const siblings =
    'function One() { const [events] = useState(conversationExecutionNative); } function Two() { const [events] = useState(store); events.subscribe(refresh); }';
  assert.equal(observerSignature(screen, siblings), '');
  const state = 'const [events] = useState(conversationExecutionNative);';
  assert.equal(observerSignature(screen, state + 'events?.canRead()'), '');
  assert.equal(observerSignature(screen, state + listener.repeat(2)), 'execution execution');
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
