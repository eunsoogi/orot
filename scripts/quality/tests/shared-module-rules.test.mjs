import { invalid, mobileRoot, runRule } from './orot-design-rule-tester.mjs';

/** Place a case in one app file with an allow list, as apps/mobile/.eslintrc.js does. */
const at = (file, allow, code) => ({
  code,
  filename: `${mobileRoot}/${file}`,
  options: [{ allow }],
});
const rejectedAt = (file, allow, code, messageId) => ({
  ...at(file, allow, code),
  errors: [{ messageId }],
});

const readModule =
  "import { NativeModules } from 'react-native';\nconst bridge = NativeModules.RecordingModule;";
const nativeOwners = ['src/native/requireNativeModule.ts'];

runRule('no-direct-native-modules', {
  valid: [
    "import { optionalNativeModule } from '../native/requireNativeModule';\noptionalNativeModule('RecordingModule');",
    "import type { NativeModules } from 'react-native';",
    "import { Platform, type NativeModules } from 'react-native';\ntype Bridge = (typeof NativeModules)[string];",
    "export type { NativeModules } from 'react-native';",
    "import { NativeModules } from './registry';\nNativeModules.RecordingModule;",
    "import * as RN from 'react-native';\nRN.Platform.OS;",
    'const NativeModules = { a: 1 };\nNativeModules.a;',
    at('src/native/requireNativeModule.ts', nativeOwners, readModule),
  ],
  invalid: [
    invalid(readModule, 'direct'),
    invalid("import { NativeModules as Modules } from 'react-native';\nModules[name];", 'direct'),
    invalid("import * as RN from 'react-native';\nRN.NativeModules.RecordingModule;", 'direct'),
    invalid("import RN from 'react-native';\nRN['NativeModules'].RecordingModule;", 'direct'),
    invalid("const { NativeModules } = require('react-native');", 'direct'),
    invalid("require('react-native').NativeModules.RecordingModule;", 'direct'),
    invalid("const { NativeModules: { RecordingModule } } = require('react-native');", 'direct'),
    invalid("async () => (await import('react-native')).NativeModules;", 'direct'),
    invalid("export { NativeModules } from 'react-native';", 'direct'),
    // An allowed name in another folder, or a neighbour of the owner, is not the owner.
    rejectedAt('src/diet/requireNativeModule.ts', nativeOwners, readModule, 'direct'),
    rejectedAt('src/native/other.ts', nativeOwners, readModule, 'direct'),
  ],
});

const readDiagnostics =
  "import { NativeModules } from 'react-native';\nNativeModules.OrotProviderDiagnostics;";
const diagnosticsOwner = ['src/providers/diagnostics.ts'];

runRule('no-direct-provider-diagnostics', {
  valid: [
    "import { providerDiagnostic } from '../providers/diagnostics';\nproviderDiagnostic(a, b, c);",
    "import { NativeModules } from 'react-native';\nNativeModules.RecordingModule;",
    "import { optionalNativeModule } from '../native/requireNativeModule';\noptionalNativeModule('RecordingModule');",
    "const name = 'OrotProviderDiagnostics';",
    at('src/providers/diagnostics.ts', diagnosticsOwner, readDiagnostics),
  ],
  invalid: [
    invalid(readDiagnostics, 'direct'),
    invalid(
      "import { NativeModules } from 'react-native';\nNativeModules['OrotProviderDiagnostics'];",
      'direct',
    ),
    invalid(
      "import { NativeModules } from 'react-native';\nconst name = 'OrotProviderDiagnostics';\nNativeModules[name];",
      'direct',
    ),
    invalid(
      "import { NativeModules } from 'react-native';\nconst { OrotProviderDiagnostics } = NativeModules;",
      'direct',
    ),
    invalid(
      "import { optionalNativeModule as read } from '../native/requireNativeModule';\nread<Bridge>('OrotProviderDiagnostics');",
      'direct',
    ),
    // Owning the general lookup does not include owning the diagnostics module.
    rejectedAt('src/native/requireNativeModule.ts', diagnosticsOwner, readDiagnostics, 'direct'),
  ],
});

const subscribe =
  "import { AppState } from 'react-native';\nAppState.addEventListener('change', listener);";
const appActiveOwner = ['src/appEntry/appForeground.ts'];

runRule('no-direct-app-state-listener', {
  valid: [
    "import { useAppForeground } from '../appEntry/appForeground';\nuseAppForeground();",
    // Reading the current state only gates one action; it does not subscribe.
    "import { AppState } from 'react-native';\nAppState.currentState === 'active';",
    "import { Dimensions } from 'react-native';\nDimensions.addEventListener('change', settle);",
    "signal.addEventListener('abort', cancel);",
    "function watch(AppState) { AppState.addEventListener('change', listener); }",
    at('src/appEntry/appForeground.ts', appActiveOwner, subscribe),
  ],
  invalid: [
    invalid(subscribe, 'direct'),
    invalid(
      "import { AppState } from 'react-native';\nAppState.addEventListener('memoryWarning', trim);",
      'direct',
    ),
    invalid(
      "import { AppState as phase } from 'react-native';\nphase?.addEventListener('change', listener);",
      'direct',
    ),
    invalid(
      "import * as RN from 'react-native';\nRN.AppState['addEventListener']('change', listener);",
      'direct',
    ),
    invalid(
      "import { AppState } from 'react-native';\nconst phase = AppState;\nphase.addEventListener('change', listener);",
      'direct',
    ),
    invalid(
      "import { AppState } from 'react-native';\nconst { addEventListener } = AppState;",
      'direct',
    ),
    rejectedAt('src/appEntry/AppRuntimeActivation.ts', appActiveOwner, subscribe, 'direct'),
  ],
});

const alert = (buttons) =>
  `import { Alert } from 'react-native';\nAlert.alert(title, message, ${buttons});`;
const pair = alert("[{ text: no, style: 'cancel' }, { text: yes, onPress }]");
const dialogOwner = ['src/ui/confirmDialog.ts'];

runRule('no-raw-confirm-alert', {
  valid: [
    "import { Alert } from 'react-native';\nAlert.alert(title);",
    "import { Alert } from 'react-native';\nAlert.alert(title, message);",
    alert('[{ text: ok, onPress }]'),
    alert("[{ text: no, style: 'cancel' }, { text: settings }, { text: album }]"),
    // The length of a spread or received list is unknown here, so it is not guessed.
    alert("[...choices, { text: no, style: 'cancel' }]"),
    alert('buttons'),
    "import { confirmDialog } from '../ui/confirmDialog';\nconfirmDialog({ title, cancelLabel, confirmLabel });",
    "import { presentConfirmation } from '../ui/confirmDialog';\npresentConfirmation(title, message, [{ text: no, style: 'cancel' }, { text: yes }]);",
    "const Alert = custom();\nAlert.alert(title, message, [{ text: no, style: 'cancel' }, { text: yes }]);",
    at('src/ui/confirmDialog.ts', dialogOwner, pair),
  ],
  invalid: [
    invalid(pair, 'pair'),
    // Without a cancel style the two buttons still ask for a decision.
    invalid(alert('[{ text: no }, { text: yes }]'), 'pair'),
    invalid(alert("ready ? [{ text: no, style: 'cancel' }, { text: yes }] : undefined"), 'pair'),
    invalid(
      "import { Alert } from 'react-native';\nconst buttons = [{ text: no, style: 'cancel' }, { text: yes }] as const;\nAlert.alert(title, message, buttons);",
      'pair',
    ),
    invalid(
      "import * as RN from 'react-native';\nRN.Alert.alert(title, message, [cancel, confirm]);",
      'pair',
    ),
    invalid(
      "import { Alert as Dialog } from 'react-native';\nconst { alert: show } = Dialog;\nshow(title, message, [cancel, confirm]);",
      'pair',
    ),
    rejectedAt('src/diet/confirmDialog.ts', dialogOwner, pair, 'pair'),
  ],
});
