import { act, render, screen } from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import { t } from '../../i18n';
import { systemChoices } from '../../layout/testSupport/systemSelectionTestSupport';
import { LiveVoicePreferencesPanel } from '../LiveVoicePreferencesPanel';

function expectEmptyPreferences() {
  for (const id of ['live-voice-language', 'live-voice-voice']) {
    const control = screen.getByTestId(id);
    expect(control).toBeDisabled();
    expect(control).toHaveProp('accessibilityValue', {
      text: t('modelSettings.featureNotSelected'),
    });
    expect(systemChoices(id)).toEqual([]);
  }
}

test('Feature Voice uses disabled rows before, during and after a failed preference load', async () => {
  const pending = deferred<{ kind: 'unavailable' }>();
  const store = { load: jest.fn(() => pending.promise) };
  const changed = jest.fn();
  const props = {
    store,
    authorityRevision: 1,
    featureRows: true,
    onDraftChange: changed,
  };
  const view = await render(
    <LiveVoicePreferencesPanel {...props} ready={false} />,
  );
  expectEmptyPreferences();
  expect(store.load).not.toHaveBeenCalled();
  await view.rerender(<LiveVoicePreferencesPanel {...props} ready />);
  expectEmptyPreferences();
  expect(store.load).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByText(t('modelSettings.liveVoicePreferenceLoading')),
  ).toBeNull();
  await act(() => pending.resolve({ kind: 'unavailable' }));
  expectEmptyPreferences();
  expect(
    screen.queryByText(t('modelSettings.liveVoicePreferenceUnavailable')),
  ).toBeNull();
  expect(changed).not.toHaveBeenCalledWith(
    expect.objectContaining({ dirty: true }),
  );
});
