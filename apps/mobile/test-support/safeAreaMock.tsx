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
