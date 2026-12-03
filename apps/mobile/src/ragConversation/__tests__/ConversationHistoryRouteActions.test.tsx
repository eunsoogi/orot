import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Button, View } from 'react-native';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
} from '../../navigation/useNavigationPrimaryAction';
import { ConversationHistoryListPane } from '../ConversationHistoryListPane';
import { ConversationHistoryContent } from '../ConversationHistoryScreen';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';

test('moves creation to the dock and hides the duplicate page button', async () => {
  const create = jest.fn();
  function Fixture() {
    const { host, actions } = useNavigationPrimaryActionHost('history');
    return (
      <NavigationPrimaryActionContext.Provider value={host}>
        <ConversationHistoryListPane
          deletion={null}
          rows={[]}
          onCreateSession={create}
          onDeleteSession={jest.fn()}
          onSelectSession={jest.fn()}
        />
        <View>
          {actions.map(action => (
            <Button
              key={action.id}
              title={action.label}
              testID={`dock-${action.id}`}
              disabled={action.disabled}
              onPress={() => {
                action.onPress();
              }}
            />
          ))}
        </View>
      </NavigationPrimaryActionContext.Provider>
    );
  }
  await render(<Fixture />);
  expect(screen.queryByTestId('conversation-history-new')).toBeNull();
  expect(screen.getByTestId('conversation-history-header')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('dock-new-history-session'));
  expect(create).toHaveBeenCalledTimes(1);
});

test('History submits the exact hidden entry only from the destructive alert action', async () => {
  const retention = createConversationSessionRetention({
    openStorage: async () => {
      throw new Error('Archive unavailable');
    },
    createId: () => 'unused',
    now: () => '2026-12-03T00:00:00.000Z',
  });
  const store = createConversationSessions({ retention });
  await store.remove(store.getSnapshot().activeId);
  const pending = store.getSnapshot().deleted;
  expect(pending).not.toBeNull();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const confirm = jest.spyOn(store, 'confirmRemove').mockResolvedValue();
  try {
    await render(
      <ConversationHistoryContent store={store} onBack={jest.fn()} />,
    );
    await fireEvent.press(
      screen.getByTestId('conversation-history-confirm-delete'),
    );
    expect(confirm).not.toHaveBeenCalled();
    const actions = alert.mock.calls[0]?.[2];
    expect(actions?.find(action => action.style === 'cancel')).toBeDefined();
    actions?.find(action => action.style === 'destructive')?.onPress?.();
    expect(confirm).toHaveBeenCalledWith(pending);
  } finally {
    alert.mockRestore();
    store.dispose();
  }
});
