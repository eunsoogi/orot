import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ScrollView } from 'react-native';
import { PersonalSourceSheet } from '../../aiFeatures/integration/PersonalSourceSheet';
import { DietEditorSheetSurface } from '../../diet/DietEditorSheetSurface';
import { ClassificationReaderWindowBody } from '../../medicalAppointments/ClassificationReaderWindowBody';
import { ArchivedPairedDetailModal } from '../../ragConversation/ArchivedPairedDetailModal';
import { PublicToolSourceSheet } from '../../ragConversation/PublicToolSourceSheet';
import { OverviewDailyReportDetail } from '../../routes/overview/OverviewDailyReportDetail';
import { AppText } from '../AppText';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';
import { FullScreenPhotoViewer } from '../FullScreenPhotoViewer';
import { MeasuredModalGeometry } from '../MeasuredModalRail';
import { topActionFrames } from '../testSupport/topActionFrames';

let mockWindow = { width: 390, height: 844, fontScale: 1, scale: 3 };
let mockTop = 59;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}));
jest.mock('react-native-safe-area-context', () => ({
  ...require('../../../test-support/safeAreaMock').safeAreaMock(),
  useSafeAreaInsets: () => ({ top: mockTop, right: 0, bottom: 34, left: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, ...mockWindow }),
}));

const none = jest.fn();
const row = 'floating-modal-action-overlay';
const text = <AppText>합성 내용</AppText>;

/** Every modal, sheet and viewer that draws buttons at its top, with its row. */
const windows: Record<string, readonly [ReactElement, string, number]> = {
  'personal source sheet': [
    <PersonalSourceSheet close={none}>
      <ScrollView>{text}</ScrollView>
    </PersonalSourceSheet>,
    row,
    1,
  ],
  'Diet editor': [
    <DietEditorSheetSurface
      title="음식 찾기"
      glassClose
      onCancel={none}
      cancelTestID="editor-close"
      testID="editor"
    >
      {text}
    </DietEditorSheetSurface>,
    row,
    1,
  ],
  'archived detail': [
    <ArchivedPairedDetailModal
      close={none}
      body={{ id: 'a', component: 'Text', variant: 'body', text: '합성 내용' }}
    />,
    row,
    1,
  ],
  'public tool source sheet': [
    <PublicToolSourceSheet
      state={{ key: 'local', choices: [] }}
      destination="Sources"
      close={none}
      open={none}
    />,
    row,
    1,
  ],
  'daily report detail': [
    <OverviewDailyReportDetail
      report={{
        title: '합성 요약',
        sections: [{ title: '핵심', content: '합성 내용' }],
      }}
      onClose={none}
      onDismiss={none}
    />,
    row,
    1,
  ],
  // Meal party, meal time, reference and reminder time share this surface.
  'confirmation sheet': [
    <ConfirmActionSheetSurface
      cancel={{ id: 'page:close', label: '닫기', testID: 'sheet-close' }}
      confirm={{ id: 'page:save', label: '저장', testID: 'sheet-save' }}
      confirmDisabled={false}
      onCancel={none}
      onConfirm={none}
      dockTestID="sheet"
      windowTestID="sheet-window"
    >
      {text}
    </ConfirmActionSheetSurface>,
    'sheet-top-lane',
    2,
  ],
  'photo viewer': [
    <FullScreenPhotoViewer
      photoURI="file:///synthetic.jpg"
      onClose={none}
      onError={none}
      closeLabel="사진 닫기"
      imageLabel="합성 사진"
      testID="photo"
    />,
    'photo-controls',
    1,
  ],
  'classification reader': [
    <MeasuredModalGeometry>
      <ClassificationReaderWindowBody
        close={none}
        closing={false}
        presentation={{ style: 'fullScreen' }}
      >
        {text}
      </ClassificationReaderWindowBody>
    </MeasuredModalGeometry>,
    'classification-reader-floating-close',
    1,
  ],
};

/** Records and Settings: safe top 59 or 82 and 23, 16 or 62.75 pt to the buttons. A
 * sheet away from the top of the window has no safe top and counts from its own
 * edges, also when it is narrower than the window. */
const sizes = [
  [390, 59, 1, 82],
  [390, 59, 0.823, 75],
  [390, 59, 3.571, 121.75],
  [320, 59, 1, 82],
  [669, 82, 1, 105],
  [669, 82, 0.823, 98],
  [390, 0, 1, 23],
  [560, 0, 1, 23],
  [560, 0, 3.571, 62.75],
] as const;

test.each(
  Object.keys(windows).flatMap(name =>
    sizes.map(size => [name, ...size] as const),
  ),
)(
  'the buttons of the %s at width %s, safe top %s and text size %s are on the line of Settings',
  async (name, width, top, fontScale, y) => {
    mockWindow = { width, height: 844, fontScale, scale: 3 };
    mockTop = top;
    const [element, rowID, count] = windows[name]!;
    await render(element);
    const frames = Object.values(topActionFrames(rowID, width));
    expect(frames).toEqual(
      [width - 116, width - 64].slice(2 - count).map(x => [x, y, 44, 44]),
    );
    expect(screen.getByTestId(rowID)).toHaveProp('pointerEvents', 'box-none');
  },
);
