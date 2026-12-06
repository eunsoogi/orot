import { render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';

test('an active Overview card reports selection failure without attempting a saved report read', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const store = createConversationSessions({
    continuousSession: async () => {
      throw new Error('Synthetic selection failure');
    },
  });
  const openDatabase = jest.fn(async () => {
    throw new Error('An unavailable session cannot open the archive');
  });
  const isCurrent = () => true;
  const isCurrentDatabase = () => false;
  function Overview() {
    const artifact = useOverviewPossibilityArtifact({
      store,
      active: true,
      isCurrent,
      openDatabase,
      isCurrentDatabase,
    });
    return <OverviewPossibilityArtifact artifact={artifact} />;
  }
  try {
    await store.synchronizeModel();
    const view = await render(<Overview />);
    try {
      // #3150: the conversation's own failure, not a saved-read error.
      expect(screen.getByRole('alert')).toHaveTextContent(
        '사용할 모델을 확인하지 못해 새 보고서를 요청할 수 없어요.',
      );
      expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
      expect(screen.queryByText(/아직 저장된 질병 가능성/)).toBeNull();
      expect(openDatabase).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    store.dispose();
    AppState.currentState = previous;
  }
});
