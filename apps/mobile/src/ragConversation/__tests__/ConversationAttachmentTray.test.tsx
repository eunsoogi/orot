import '../../../test-support/mocks/hiddenSymbols';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import {
  ConversationAttachmentTile,
  ConversationAttachmentTray,
  conversationAttachmentTrayHeight,
} from '../ConversationAttachmentTray';

test.each([false, true])(
  'uses one reserved row for photo, file, material and recording (compact %s)',
  async compact => {
    const remove = jest.fn();
    const kinds = ['file', 'material', 'recording'] as const;
    await render(
      <ConversationAttachmentTray
        compact={compact}
        documents={kinds.map(kind => ({
          kind,
          title: `Synthetic ${kind}`,
          removeLabel: `Remove ${kind}`,
          onRemove: () => remove(kind),
          status:
            kind === 'material' ? 'Verify authorized delivery' : undefined,
        }))}
      >
        <ConversationAttachmentTile
          compact={compact}
          removeLabel="Remove photo"
          onRemove={() => remove('photo')}
        >
          <View testID="synthetic-photo" />
        </ConversationAttachmentTile>
      </ConversationAttachmentTray>,
    );
    const tray = within(screen.getByTestId('conversation-photo-tray'));
    const side = compact ? 56 : 72;
    expect(conversationAttachmentTrayHeight(compact)).toBe(side + 14);
    const photo = tray.getByTestId('conversation-photo-card');
    expect(photo).toHaveStyle({ width: side, height: side });
    for (const kind of kinds) {
      const card = tray.getByTestId(`conversation-${kind}-selection`);
      expect(card).toHaveStyle({ width: side, height: side });
      expect(within(card).getByText(`Synthetic ${kind}`)).toHaveProp(
        'numberOfLines',
        1,
      );
      const action = within(card).getByRole('button', {
        name: `Remove ${kind}`,
      });
      expect(action).toHaveStyle({ width: 44, height: 44, top: 0, right: 0 });
      await fireEvent.press(action);
    }
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Verify authorized delivery',
    );
    expect(remove.mock.calls).toEqual(kinds.map(kind => [kind]));
  },
);
