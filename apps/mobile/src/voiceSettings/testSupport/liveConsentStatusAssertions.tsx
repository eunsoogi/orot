import type { ComponentType } from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import * as liveSettings from '../liveResponsesSettings';
import { LiveToolsConsentStatus } from '../LiveToolsConsentStatus';
import { createLiveConversationToolsSettingsFixture } from './liveConversationToolsSettingsFixture';

export async function assertCompletedReviewFocus(
  Route: ComponentType<{ commonTools?: true }>,
  saveThrough: (allows: number) => Promise<void>,
) {
  const f = createLiveConversationToolsSettingsFixture();
  const focus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus');
  const node = jest
    .spyOn(require('react-native'), 'findNodeHandle')
    .mockReturnValue(77);
  try {
    await render(<Route />);
    await saveThrough(2);
    const status = await render(
      <LiveToolsConsentStatus
        revision={1}
        reviewDisabled={false}
        onReview={() => {}}
      />,
    );
    expect(
      await status.findByTestId('live-tools-consent-required'),
    ).toBeVisible();
    expect(focus).not.toHaveBeenCalled();
    await render(<Route commonTools />);
    await saveThrough(1);
    await status.rerender(
      <LiveToolsConsentStatus
        revision={1}
        completedReview={{ revision: 1, backend: 'gpt-6-luna' }}
        reviewDisabled={false}
        onReview={() => {}}
      />,
    );
    expect(focus).not.toHaveBeenCalled();
    await status.rerender(
      <LiveToolsConsentStatus
        revision={1}
        completedReview={{ revision: 1, backend: 'gpt-6-sol' }}
        reviewDisabled={false}
        onReview={() => {}}
      />,
    );
    expect(await status.findByTestId('live-tools-disable')).toBeVisible();
    expect(status.queryByTestId('live-tools-review')).toBeNull();
    expect(node).toHaveBeenCalledWith({ testID: 'live-tools-disable' });
    expect(focus).toHaveBeenCalledWith(77);
    expect(focus).toHaveBeenCalledTimes(1);
  } finally {
    node.mockRestore();
    focus.mockRestore();
    f.db.close();
  }
}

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
