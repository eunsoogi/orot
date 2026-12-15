import { createContext, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

/** Load the library's own mock lazily, after Jest has registered the factory.
 * Its provider and initial frame differ from the fixed-inset layout fixture. */
export function safeAreaMock() {
  return jest.requireActual('react-native-safe-area-context/jest/mock').default;
}

type Children = { children?: ReactNode };
function Wrapper({ children }: Children) {
  return <>{children}</>;
}
function Surface({
  children,
  testID,
  style,
}: Children & {
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View testID={testID} style={style}>
      {children}
    </View>
  );
}

/** Layout tests supply their own geometry. Only tests inspecting the native
 * surface need an extra View in the rendered tree. */
export function fixedSafeAreaMock(bottom: number, showSurface = false) {
  const insets = { top: 0, left: 0, right: 0, bottom };
  return {
    SafeAreaInsetsContext: createContext(insets),
    useSafeAreaInsets: () => insets,
    SafeAreaProvider: Wrapper,
    SafeAreaView: showSurface ? Surface : Wrapper,
  };
}

/** Consumers that observe layout updates need a fresh value on each read. */
export function measuredSafeAreaMock(bottom: number) {
  const area = fixedSafeAreaMock(bottom);
  return {
    ...area,
    useSafeAreaInsets: () => ({ ...area.useSafeAreaInsets() }),
  };
}

function EdgeSurface({
  children,
  edges,
  style,
  testID,
}: Children & {
  edges?: readonly string[];
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <View accessibilityHint={edges?.join(',')} style={style} testID={testID}>
      {children}
    </View>
  );
}

/** Action bars may be mounted outside a provider. Route tests also need
 * provider geometry, while both inspect the reserved edges on the host. */
export function edgeSafeAreaMock(bottom?: number) {
  const area =
    bottom === undefined
      ? { SafeAreaInsetsContext: createContext(null) }
      : measuredSafeAreaMock(bottom);
  return { ...area, SafeAreaView: EdgeSurface };
}

function PlainSurface({ children }: Children) {
  return <View>{children}</View>;
}

export function framedSafeAreaMock(
  frame: { width: number; height: number },
  readInsets: () => {
    top: number;
    right: number;
    left: number;
    bottom: number;
  },
  exposeEdges = false,
) {
  return {
    useSafeAreaInsets: readInsets,
    useSafeAreaFrame: () => ({ x: 0, y: 0, ...frame }),
    SafeAreaProvider: Wrapper,
    SafeAreaView: exposeEdges ? EdgeSurface : PlainSurface,
  };
}
