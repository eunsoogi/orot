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
