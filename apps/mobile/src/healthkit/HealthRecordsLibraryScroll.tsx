import { useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { NavigationRouteFloatingHeaderHost } from '../navigation/NavigationRouteFloatingHeader';
import { settingsListColors } from '../routes/settingsListColors';

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

function createViewportScroll() {
  let offset = 0;
  const listeners = new Set<() => void>();
  return {
    readOffset: () => offset,
    observeViewportScroll(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onScroll({ nativeEvent }: ScrollEvent) {
      const next = Math.max(0, nativeEvent.contentOffset.y);
      if (!Number.isFinite(next) || next === offset) return;
      offset = next;
      listeners.forEach(listener => listener());
    },
  };
}

/** The owned FlatList remains the only vertical scroller. Only its detached
 * title paint follows offset changes; data and virtual row state do not. */
export function HealthRecordsLibraryScroll({
  children,
}: {
  children: (onScroll: (event: ScrollEvent) => void) => ReactNode;
}) {
  const [scroll] = useState(createViewportScroll);
  return (
    <NavigationRouteFloatingHeaderHost scroll={scroll}>
      {children(scroll.onScroll)}
    </NavigationRouteFloatingHeaderHost>
  );
}

/** A static separator keeps virtualized row identity stable during refresh. */
export function HealthRecordsCategoryDivider() {
  return (
    <View
      testID="health-record-category-divider"
      style={healthRecordsLibraryScrollStyles.divider}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    />
  );
}

export const healthRecordsLibraryScrollStyles = StyleSheet.create({
  scroll: { flex: 1, minHeight: 0 },
  container: {
    paddingHorizontal: pageHeadingHorizontalInset,
    paddingBottom: appSpacing.bottom,
  },
  listHeader: { marginBottom: appSpacing.lg },
  divider: {
    // FlatList puts the separator inside the preceding cell, so own both gaps.
    marginVertical: appSpacing.sm,
    backgroundColor: settingsListColors.separator,
    height: StyleSheet.hairlineWidth,
  },
});
