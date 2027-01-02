import '../../../test-support/mocks/memoryDatabase';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import {
  conversationChangeFixture,
  save,
} from '../../storage/testSupport/conversationChangeFixture';
import {
  MemorySourceButton,
  OpenMemorySourceContext,
} from '../MemorySourceButton';

const name = t('conversationChange.openSource');

test('a memory leads to the message of the person until that message is deleted', async () => {
  const f = await conversationChangeFixture();
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  try {
    const older = await f.say('저는 땅콩 알레르기가 있어요.');
    // Asked in another message, but said in the first one.
    await f.say('내 알레르기를 기억해 줘.', [
      save('땅콩 알레르기가 있어요.', '땅콩 알레르기가 있어요'),
    ]);
    const [memory] = await f.history.list();
    const open = jest.fn();
    const button = (
      <OpenMemorySourceContext.Provider value={open}>
        <MemorySourceButton entryId={memory!.id} />
      </OpenMemorySourceContext.Provider>
    );
    const view = await render(button);
    await fireEvent.press(await screen.findByRole('link', { name }));
    expect(open).toHaveBeenCalledWith(older.requestId);
    await view.unmount();

    await f.storage.deleteSession('session');
    await render(button);
    await act(async () => {
      await new Promise<void>(resolve => setImmediate(() => resolve()));
    });
    expect(screen.queryByRole('link', { name })).toBeNull();
  } finally {
    f.close();
  }
});
