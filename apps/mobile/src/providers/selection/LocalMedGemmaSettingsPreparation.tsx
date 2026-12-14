import { useLayoutEffect, useRef, type ElementRef } from 'react';
import { prepareNativeMedGemmaLiteratureConsent } from '../../agent/execution/reviewMedGemmaLiteratureConsent';
import TypedControl, {
  Commands,
} from './OrotTypedMedGemmaSettingsNativeComponent';
import {
  findNodeHandle,
  TurboModuleRegistry,
  type TurboModule,
  Platform,
  requireNativeComponent,
  StyleSheet,
  UIManager,
  useWindowDimensions,
  type ViewProps,
} from 'react-native';

interface TypedWriter extends TurboModule {
  registerWriter(
    tag: number,
    receive: (
      receipt: Parameters<
        ReturnType<typeof prepareNativeMedGemmaLiteratureConsent>
      >[0],
    ) => void,
  ): (() => void) | undefined;
}

function currentTypedWriter() {
  if (Platform.OS !== 'ios') return null;
  return TurboModuleRegistry.get<TypedWriter>(
    'OrotTypedMedGemmaSettingsWriter',
  );
}

function TypedSettings({ writer }: { readonly writer: TypedWriter }) {
  const ref = useRef<ElementRef<typeof TypedControl>>(null);
  const { fontScale } = useWindowDimensions();
  useLayoutEffect(() => {
    const view = ref.current;
    const tag = view && findNodeHandle(view);
    if (!view || tag == null) return;
    const accept = prepareNativeMedGemmaLiteratureConsent();
    let unregister: (() => void) | undefined;
    try {
      unregister = writer.registerWriter(tag, receipt => {
        accept(receipt).catch(() => {});
      });
      if (!unregister) return;
      Commands.connectWriter(view);
      return unregister;
    } catch {
      // A replaced mount can reject the command before React owns cleanup.
      unregister?.();
    }
  }, [writer]);
  return (
    <TypedControl
      ref={ref}
      active
      style={[styles.root, { minHeight: 164 * Math.max(1, fontScale) }]}
    />
  );
}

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
  const writer = currentTypedWriter();
  if (writer) return <TypedSettings writer={writer} />;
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
