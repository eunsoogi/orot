import { fireEvent, screen, waitFor } from '@testing-library/react-native';
export const selectRecordsQueueTab = async (tab: 'overview' | 'records') => {
  const target = 'navigation-tab-' + tab;
  await waitFor(() => expect(screen.getByTestId(target)).toBeEnabled());
  await fireEvent(
    screen.getByTestId('navigation-bar-native-surface'),
    'action',
    { nativeEvent: { id: 'tab-' + tab } },
  );
  await waitFor(() => expect(screen.getByTestId(target)).toBeSelected());
};
