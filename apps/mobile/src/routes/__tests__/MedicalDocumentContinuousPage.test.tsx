import '../../../test-support/mocks/bottomSafeArea';
import '../../../test-support/mocks/hiddenSymbols';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { savedSourceDocument } from '../../medicalDocuments/testSupport/medicalDocumentSourceViewFixtures';
import { hubSpacing } from '../../layout/hubSpacing';
import { navigationText } from '../../i18n/navigation';
import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import { reportRegisteredActionHeading } from '../../navigation/testSupport/registeredActionHeading';
import { ordinary } from '../../navigation/testSupport/physicalRailHarness';
import { pressPageAction } from '../../aiFeatures/integration/testSupport/pressPageAction';
import {
  createMedicalDocumentImportTestService as service,
  renderMedicalDocumentRecords as renderRecords,
  stagedMedicalDocument as staged,
} from '../testSupport/renderMedicalDocumentRecords';

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');

beforeEach(() => {
  mockMeasureInWindow();
});
afterEach(() => {
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});

function pageContent() {
  // Match App's root Records scene: document children must contribute content, never another vertical viewport.
  expect(
    screen.container.queryAll(
      node => node.type === 'RCTScrollView' && node.props.horizontal !== true,
    ),
  ).toHaveLength(1);
  return within(screen.getByTestId('navigation-route-scroll'));
}

async function pressDocumentAction(id: string, label: string) {
  const direct = screen.queryByTestId(id);
  if (direct) {
    expect(direct).toBeEnabled();
    await fireEvent.press(direct);
  } else {
    const overflow = screen.getByTestId('navigation-page-action-overflow');
    expect(overflow).toBeEnabled();
    await pressPageAction(overflow, label);
  }
}

test.each([1, 2])(
  'keeps every staged page and failed-save recovery in the Records scene at font scale %s',
  async fontScale => {
    const imports = service({
      saveDocument: jest
        .fn()
        .mockRejectedValueOnce(new Error('Synthetic write failure'))
        .mockResolvedValueOnce('saved'),
    });
    await renderRecords(imports, fontScale);
    await fireEvent.press(
      screen.getByTestId('records-import-medical-document'),
    );
    const content = pageContent();
    const flow = content.getByTestId('records-document-review-layout');
    const primary = content.getByTestId(
      'records-document-review-layout-primary',
    );
    const secondary = content.getByTestId(
      'records-document-review-layout-secondary',
    );
    expect(StyleSheet.flatten(flow.props.style)).toMatchObject({
      flexDirection: 'column',
      gap: hubSpacing.item,
    });
    expect(flow.children[0]).toBe(primary);
    expect(flow.children[1]).toBe(secondary);
    expect(
      content.getByTestId('medical-document-review-description'),
    ).toHaveTextContent(/진단과 약 변경은 자동으로 확정되지 않아요\./);
    for (let index = 0; index < 24; index += 1) {
      expect(
        content.getByTestId(`medical-document-review-text-${index}`),
      ).toHaveTextContent(staged.sections[index]!.text);
      expect(
        content.getByTestId(`medical-document-review-text-${index}`).props
          .selectable,
      ).toBe(true);
    }
    await pressDocumentAction('medical-document-save', '기록으로 저장');
    expect(
      content.getByTestId('medical-document-import-status'),
    ).toHaveTextContent(/문서를 불러오지 못했어요\./);
    expect(
      content.getByTestId('medical-document-review-text-23'),
    ).toHaveTextContent(staged.sections[23]!.text);
    await pressDocumentAction('medical-document-save', '기록으로 저장');
    expect(imports.saveDocument).toHaveBeenNthCalledWith(1, staged);
    expect(imports.saveDocument).toHaveBeenNthCalledWith(2, staged);
    expect(imports.selectDocument).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('medical-document-review-title')).toBeNull();
  },
);

test('retains staged content when discard fails, then returns through the existing cancel action', async () => {
  const imports = service({
    discardDocument: jest
      .fn()
      .mockRejectedValueOnce(new Error('Synthetic cleanup failure'))
      .mockResolvedValueOnce(undefined),
  });
  await renderRecords(imports, 2);
  await fireEvent.press(screen.getByTestId('records-import-medical-document'));
  const content = pageContent();
  await pressDocumentAction('medical-document-cancel', '가져오지 않기');
  expect(content.getByTestId('medical-document-import-status')).toBeTruthy();
  expect(content.getByTestId('medical-document-review-text-23')).toBeTruthy();
  await pressDocumentAction('medical-document-cancel', '가져오지 않기');
  expect(imports.discardDocument).toHaveBeenCalledTimes(2);
  expect(imports.saveDocument).not.toHaveBeenCalled();
  expect(screen.getByTestId('records-import-medical-document')).toBeTruthy();
});

test.each([1, 2])(
  'keeps saved text, provenance and Back in the same scene at font scale %s',
  async fontScale => {
    const detail = savedSourceDocument();
    const imports = service({
      listDocuments: jest.fn().mockResolvedValue([detail]),
      getDocument: jest.fn().mockResolvedValue(detail),
    });
    await renderRecords(imports, fontScale);
    await fireEvent.press(screen.getByTestId('medical-document-source-0'));
    const content = pageContent();
    expect(
      content.getByTestId('medical-document-source-title'),
    ).toHaveTextContent(detail.title!);
    expect(
      content.getByTestId('medical-document-source-review-state'),
    ).toHaveTextContent('아직 검토되지 않았어요.');
    expect(
      content.getByTestId('medical-document-source-locator-0'),
    ).toHaveTextContent('2쪽 위치 1–25');
    expect(
      content.getByTestId('medical-document-source-text-3'),
    ).toHaveTextContent('Synthetic text without a locator');
    expect(
      content.getByTestId('medical-document-source-text-3').props.selectable,
    ).toBe(true);
    expect(
      content.queryByText(/원본 파일|PDF 파일 상태|하이라이트/),
    ).toBeNull();
    expect(content.queryByTestId('medical-document-source-back')).toBeNull();
    await pressDocumentAction(
      'navigation-back',
      navigationText.back.accessibilityLabel,
    );
    expect(screen.getByTestId('medical-document-source-0')).toBeTruthy();
    expect(imports.getDocument).toHaveBeenCalledWith(detail.id);
  },
);

test.each([390, 880])(
  'the natural saved Medical title admits the shared floating Delete outside its existing reading panels at %ip',
  async width => {
    const detail = { ...savedSourceDocument(), title: '검진.pdf' };
    const imports = service({
      listDocuments: jest.fn().mockResolvedValue([detail]),
      getDocument: jest.fn().mockResolvedValue(detail),
    });
    await renderRecords(imports, 1, { width, height: 760 });
    if (width === 390) await reportOrdinaryPhoneGeometry();
    else
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        {
          nativeEvent: {
            ...ordinary,
            windowBounds: { x: 0, y: 0, width, height: 760 },
            hasHinge: true,
            systemTopBarFrame: { x: 0, y: 0, width, height: 50 },
          },
        },
      );
    await fireEvent.press(
      await screen.findByTestId('medical-document-source-0'),
    );
    expect(
      await screen.findByTestId('medical-document-source-title'),
    ).toHaveTextContent(detail.title);
    const evidence = screen.getByTestId('medical-document-source-text-3');
    const reading = screen.getByTestId('medical-document-source-detail-layout');
    const layout = StyleSheet.flatten(reading.props.style);
    expect(screen.getByTestId('navigation-direct-pending-dock')).toBeVisible();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    await reportRegisteredActionHeading(width, 760, 120);
    const top = within(screen.getByTestId('navigation-top-chrome'));
    expect(top.getByTestId('medical-document-delete')).toHaveStyle({
      width: 44,
      height: 44,
    });
    expect(screen.getAllByTestId('medical-document-source-title')).toHaveLength(
      1,
    );
    expect(screen.getAllByTestId('medical-document-delete')).toHaveLength(1);
    expect(screen.queryByTestId('navigation-direct-pending-dock')).toBeNull();
    expect(screen.getByTestId('medical-document-source-text-3')).toBe(evidence);
    expect(screen.getByTestId('medical-document-source-detail-layout')).toBe(
      reading,
    );
    expect(StyleSheet.flatten(reading.props.style)).toEqual(layout);
    expect(imports.getDocument).toHaveBeenCalledTimes(1);
  },
);
