/** Existing keyboard-return fixture preserves selected edges and the home indicator. */
import { edgeSafeAreaMock } from '../../../test-support/safeAreaMock';
export function safeAreaEdgesMock() {
  return edgeSafeAreaMock(34);
}
