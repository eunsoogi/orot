import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import {
  attached,
  keyboardBelow,
  mountRailActions,
} from '../testSupport/physicalRailHarness';

import { openGeometry } from '../testSupport/navigationOpenGeometry';

const escapeID = 'navigation-unfit-rail-escape';

test('queued page tap cannot act on a route already left in the same JS turn', async () => {
  const h = await mountRailActions();
  const geometry = attached('right', openGeometry);
  const keyboard = keyboardBelow(openGeometry, 182);
  await h.report(geometry);
  await h.report({ ...geometry, dockedKeyboardFrame: keyboard });
  await h.resizeForKeyboard(keyboard.height);
  const escape = within(screen.getByTestId(escapeID));
  await fireEvent.scroll(
    escape.getByTestId('navigation-floating-action-pages'),
    {
      nativeEvent: { contentOffset: { x: 88, y: 0 } },
    },
  );
  const retired = escape.getByTestId('fixture-delete').props.onPress;
  await act(() => {
    h.controller.push('other');
    retired();
  });
  expect(h.onDelete).not.toHaveBeenCalled();
});
