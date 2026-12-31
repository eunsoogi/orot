import { pairRows } from '../../../test-support/pairRows';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ScrollView } from 'react-native';
import { PersonalSourceSheet } from '../../aiFeatures/integration/PersonalSourceSheet';
import { DietEditorSheetSurface } from '../../diet/DietEditorSheetSurface';
import { ClassificationReaderWindowBody } from '../../medicalAppointments/ClassificationReaderWindowBody';
import { ScheduleEventSheet } from '../../calendar/ScheduleEventSheet';
import { ArchivedPairedDetailModal } from '../../ragConversation/ArchivedPairedDetailModal';
import { ConversationA2UIModalView } from '../../ragConversation/ConversationA2UIModalView';
import { PublicToolSourceSheet } from '../../ragConversation/PublicToolSourceSheet';
import { OverviewDailyReportDetail } from '../../routes/overview/OverviewDailyReportDetail';
import { AppText } from '../AppText';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';
import { FullScreenPhotoViewer } from '../FullScreenPhotoViewer';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { MeasuredModalGeometry } from '../MeasuredModalRail';
import { modalGeometry } from '../testSupport/modalWindowGeometry';
import { layoutScreen, overlaps } from '../testSupport/measuredLayout';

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

const startDate = '2026-12-24T01:00:00.000Z';
const endDate = '2026-12-24T02:00:00.000Z';
const scheduleItem = {
  rowKey: 'synthetic',
  isNextVisit: false,
  canSelect: true,
  event: {
    calendarEventIdentifier: 'synthetic',
    calendarEventSnapshot: {
      title: '합성 진료 일정',
      startDate,
      endDate,
      timeZoneIdentifier: null,
      isAllDay: false,
      occurrenceDate: null,
      isDetached: false,
      recurrenceRules: [],
    },
    effectiveAt: startDate,
    endsAt: endDate,
    startDate,
    endDate,
  },
};

/** Every modal, sheet and viewer that draws buttons at its top, with its row. */
const windows: Record<string, readonly [ReactElement, string, number]> = {
  'personal source sheet': [
    <PersonalSourceSheet close={none}>
      <ScrollView>{text}</ScrollView>
    </PersonalSourceSheet>,
    row,
    1,
  ],
  'schedule event sheet': [
    <ScheduleEventSheet
      date="2026-12-24"
      items={[scheduleItem]}
      isSelected={() => false}
      draftActive={false}
      selectionDisabled={false}
      close={none}
      open={none}
      select={none}
    />,
    row,
    1,
  ],
  'A2UI window': [
    <ConversationA2UIModalView close={none} panel={text} />,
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

const sensor = 'navigation-window-geometry-sensor';
const hidden = { includeHiddenElements: true };

/** The schedule fills the window only over a screen with a side rail. */
async function openWindow(name: string) {
  const [element] = windows[name]!;
  if (name !== 'schedule event sheet') return render(element);
  const stage = (open: boolean) => (
    <NavigationGeometryProvider>
      {open ? element : null}
    </NavigationGeometryProvider>
  );
  const view = await render(stage(false));
  await fireEvent(screen.getByTestId(sensor, hidden), 'geometryChange', {
    nativeEvent: modalGeometry('right'),
  });
  await view.rerender(stage(true));
  const sheet = within(screen.getByTestId('schedule-event-sheet'));
  await fireEvent(sheet.getByTestId(sensor, hidden), 'geometryChange', {
    nativeEvent: modalGeometry('compact'),
  });
  return view;
}

/** Records and Settings: safe top 59 or 82 and 23, 16 or 63 pt to the buttons. A sheet
 * away from the window top has no safe top and counts from its own edges. */
const sizes = [
  [390, 59, 1, 82],
  [390, 59, 0.823, 75],
  [320, 59, 1, 82],
  [669, 82, 1, 105],
  [669, 82, 0.823, 98],
  [390, 0, 1, 23],
  [560, 0, 1, 23],
  [560, 0, 3.571, 63],
] as const;
test.each([
  // The largest text leaves each window the least room.
  ...Object.keys(windows).map(name => [name, 390, 59, 3.571, 122] as const),
  ['Diet editor', 390, 59, 1, 82] as const, // its title beside the buttons
  ...pairRows(Object.keys(windows), sizes).map(
    ([name, size]) => [name, ...size] as const,
  ),
])(
  'the buttons of the %s at width %s, safe top %s and text size %s are on the line of Settings',
  async (name, width, top, fontScale, y) => {
    mockWindow = { width, height: 844, fontScale, scale: 3 };
    mockTop = top;
    const [, rowID, count] = windows[name]!;
    await openWindow(name);
    const nodes = layoutScreen({ ...mockWindow, safeTop: top, safeBottom: 34 });
    const inRow = ({ parents }: (typeof nodes)[number]) =>
      parents.at(-1)?.testID === rowID;
    const buttons = nodes.filter(inRow);
    expect(
      buttons.map(node => [node.x, node.y, node.width, node.height]),
    ).toEqual(
      [width - 116, width - 64].slice(2 - count).map(x => [x, y, 44, 44]),
    );
    // At the start of the content no line of text and no button is under them.
    for (const node of nodes)
      if (!inRow(node) && (node.text || node.button))
        for (const button of buttons)
          expect([
            node.text ?? node.testID,
            overlaps(node.drawn ?? node, button),
          ]).toEqual([node.text ?? node.testID, false]);
    expect(screen.getByTestId(rowID)).toHaveProp('pointerEvents', 'box-none');
  },
);
