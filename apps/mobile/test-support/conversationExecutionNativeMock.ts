/** Never share a Jest function between module factories. The default is
 * deliberately unconfigured so absence and an explicit null stay distinct. */
export function conversationExecutionNativeMock(initial?: () => null) {
  const conversationExecutionNative = jest.fn();
  if (initial) conversationExecutionNative.mockImplementation(initial);
  return { conversationExecutionNative };
}

/** Resolve bridge state at access time, including during a simulated lock.
 * Preserve the injected function itself so callers can assert on its calls. */
export function protectedExecutionMock(
  readProtection?: () => () => Promise<boolean | null>,
  bridgeAvailable: () => boolean = () => true,
  subscribe = false,
) {
  return {
    conversationExecutionNative: () => ({
      bridgeAvailable: bridgeAvailable(),
      ...(readProtection && { protectedDataAvailable: readProtection() }),
      ...(subscribe && { subscribe: () => () => {} }),
    }),
  };
}
