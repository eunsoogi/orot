import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import {
  expectInside,
  expectSharedPageHeading,
} from '../../layout/pageHeadingTestSupport';
import { RecordingReviewRoute } from '../RecordingReviewRoute';

// Only the title and its scroll owner are under test; panels render nothing.
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../navigation/NavigationRouteScrollView', () => {
  const { View } = require('react-native');
  return {
    NavigationRouteScrollView: ({ children }: { children: ReactNode }) => (
      <View testID="navigation-route-scroll">{children}</View>
    ),
  };
});
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../recording/RecordingSelectionContext', () => ({
  useRecordingSelection: () => ({
    selection: {
      summary: {
        source: { id: 'recording-a', title: 'Synthetic recording' },
        durationMs: 3000,
      },
      autoPlay: false,
    },
  }),
}));
jest.mock('../../recording/useAutomaticRecordingTranscription', () => ({
  useAutomaticRecordingTranscription: () => ({}),
}));
jest.mock('../../recording/useRouteRecordingPlayback', () => ({
  useRouteRecordingPlayback: () => ({}),
}));
jest.mock('../../recording/useRecordingDetailPlayback', () => ({
  useRecordingDetailPlayback: () => ({}),
}));
jest.mock('../../recording/recordingService', () => ({ recordingService: {} }));
jest.mock('../../transcription/transcriptEvidenceService', () => ({
  transcriptEvidenceService: {},
}));
jest.mock('../../recording/RecordingPlaybackControls', () => () => null);
jest.mock('../../recording/RecordingExportPanel', () => () => null);
jest.mock('../../transcription/TranscriptEvidencePanel', () => () => null);
jest.mock('../../encounterReview/EncounterReviewPanel', () => ({
  EncounterReviewPanel: () => null,
}));
jest.mock('../../recording/SavedRecordingDeleteAction', () => ({
  SavedRecordingDeleteAction: () => null,
}));

test('the saved recording title uses the Settings page title in the route scroll', async () => {
  await render(<RecordingReviewRoute />);
  const title = screen.getByTestId('recording-detail-title');
  expectSharedPageHeading(title, 'Synthetic recording');
  expectInside(title, screen.getByTestId('navigation-route-scroll'));
  expect(title.parent).toHaveStyle({ paddingHorizontal: 20, paddingTop: 24 });
});
