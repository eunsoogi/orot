import {
  Platform,
  requireNativeComponent,
  StyleSheet,
  UIManager,
  useWindowDimensions,
  type ViewProps,
} from 'react-native';

const managerName = 'LocalMedGemmaSettingsControl';
let NativeControl:
  ReturnType<typeof requireNativeComponent<ViewProps>> | undefined;

function registeredControl() {
  if (Platform.OS !== 'ios') return undefined;
  try {
    // Registration is a render capability only. A native view still has to
    // prove its actual visible/protected owner before any explicit action.
    if (!UIManager.getViewManagerConfig(managerName)) return undefined;
    NativeControl ??= requireNativeComponent<ViewProps>(managerName);
    return NativeControl;
  } catch {
    return undefined;
  }
}

/** Hosts the existing native review/status control without exposing commands,
 * authorization inputs or callbacks to React. Never starts a transfer. */
export function LocalMedGemmaSettingsPreparation() {
  const { fontScale } = useWindowDimensions();
  const Control = registeredControl();
  return Control ? (
    <Control
      style={[styles.root, { minHeight: 112 * Math.max(1, fontScale) }]}
    />
  ) : null;
}

const styles = StyleSheet.create({
  root: { width: '100%' },
});
