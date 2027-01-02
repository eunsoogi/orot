import { useEffect, useState } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { readProviderDiagnosticsBridge } from '../providers/diagnostics';
import NativeMarker from './OrotColdOverviewMountNativeComponent';

let retired = false;
let completion: Promise<unknown> | undefined;
const retirementListeners = new Set<() => void>();

function retire() {
  retired = true;
  const listeners = [...retirementListeners];
  retirementListeners.clear();
  listeners.forEach(listener => listener());
}

/** A zero-size sibling, not a wrapper or a cover. Only native observation end
 * removes it, so no React-only timer can shorten or extend the watch. */
export function ColdOverviewMountMarker() {
  const [bridge] = useState(() =>
    !retired &&
    Platform.OS === 'ios' &&
    (globalThis as { nativeFabricUIManager?: unknown }).nativeFabricUIManager !=
      null
      ? readProviderDiagnosticsBridge('coldOverview')
      : undefined,
  );
  const [visible, setVisible] = useState(
    () => typeof bridge?.awaitColdOverviewEnd === 'function',
  );
  useEffect(() => {
    if (!visible || !bridge?.awaitColdOverviewEnd) return;
    const hide = () => setVisible(false);
    if (retired) {
      hide();
      return;
    }
    retirementListeners.add(hide);
    completion ??= Promise.resolve()
      .then(() => bridge.awaitColdOverviewEnd!())
      .then(retire, retire);
    // The native wait belongs to the process; do not retain a replaced view's listener.
    return () => {
      retirementListeners.delete(hide);
    };
  }, [bridge, visible]);
  return visible ? (
    <NativeMarker
      style={styles.marker}
      collapsable={false}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  ) : null;
}

const styles = StyleSheet.create({
  marker: { position: 'absolute', width: 0, height: 0 },
});
