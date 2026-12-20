import { act, render, screen } from '@testing-library/react-native';
import * as liveSettings from '../liveResponsesSettings';
import { LiveToolsConsentStatus } from '../LiveToolsConsentStatus';
import { createLiveConversationToolsSettingsFixture } from './liveConversationToolsSettingsFixture';

export async function assertPendingReviewStatus() {
  const f = createLiveConversationToolsSettingsFixture();
  let resolve!: (value: liveSettings.LiveResponsesSettings) => void;
  const pending = new Promise<liveSettings.LiveResponsesSettings>(done => {
    resolve = done;
  });
  const load = jest
    .spyOn(liveSettings, 'loadLiveResponsesSettings')
    .mockReturnValueOnce(pending);
  try {
    await render(
      <LiveToolsConsentStatus
        revision={1}
        reviewDisabled
        onReview={() => {}}
      />,
    );
    const placeholder = screen.getByTestId(
      'live-tools-consent-status-placeholder',
      { includeHiddenElements: true },
    );
    expect(placeholder).toHaveProp('accessibilityElementsHidden', true);
    expect(placeholder).toHaveStyle({ minHeight: 96 });
    await act(() => resolve({ kind: 'off' }));
    expect(
      screen.queryByTestId('live-tools-consent-status-placeholder', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
  } finally {
    load.mockRestore();
    f.db.close();
  }
}
