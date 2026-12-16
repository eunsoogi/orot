import { createContext, createElement, Fragment, type ReactNode } from 'react';
import { View } from 'react-native';

const insets = { top: 0, left: 0, right: 0, bottom: 34 };

/**
 * A `react-native-safe-area-context` stand-in for keyboard return tests. Its
 * `SafeAreaView` exposes the edges it still reserves as `accessibilityHint`, so
 * a test can see whether the tab bar reclaimed the bottom edge.
 */
export function safeAreaEdgesMock() {
  return {
    SafeAreaInsetsContext: createContext(insets),
    useSafeAreaInsets: () => insets,
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    SafeAreaView: ({
      children,
      edges,
      testID,
    }: {
      children?: ReactNode;
      edges?: readonly string[];
      testID?: string;
    }) =>
      createElement(
        View,
        { accessibilityHint: edges?.join(','), testID },
        children,
      ),
  };
}
