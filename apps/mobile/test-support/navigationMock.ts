/** Preserve the rest of React Navigation only in suites that run the real
 * navigator. A hook-only double must not pull the navigation tree into a
 * component test or freeze a changing focus value at import time. */
export function navigationMock(
  useIsFocused: () => boolean = () => true,
  includeNavigator = false,
) {
  return {
    ...(includeNavigator && jest.requireActual('@react-navigation/native')),
    useIsFocused,
  };
}

/** A mounted route must keep reading the current controller, including
 * the synthetic focus listener exposed by the test. */
export function controlledNavigationMock<T extends { isFocused(): boolean }>(
  get: () => T,
) {
  return {
    ...navigationMock(() => get().isFocused(), true),
    useNavigation: get,
  };
}

export function navigationContextMock() {
  return {
    ...navigationMock(),
    NavigationContext: require('react').createContext(null),
  };
}
