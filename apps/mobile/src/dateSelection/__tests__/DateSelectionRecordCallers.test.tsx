// Record date inputs: manual history and medical document exam dates.
// These host tests read the request each caller sends to the shared native
// date sheet (range, initial day, title and copy, display language) and
// replay native results to check the screen's own contract. Synthetic dates.
import '../../../test-support/mocks/hiddenSymbols';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ManualHistoryDateControls } from '../../manualHistory/ManualHistoryDateControls';
import { MedicalDocumentExamDateControl } from '../../medicalDocuments/MedicalDocumentExamDateControl';
import * as i18n from '../../i18n';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { dividedGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { DateSelectionSheet } from '../DateSelectionSheet';
import {
  deliver,
  expectLanguage,
  languages,
  resetLanguages,
  sent,
  useLanguages,
} from '../testSupport/dateSelectionLanguages';

jest.mock('../../i18n', () =>
  jest
    .requireActual('../testSupport/dateSelectionLanguages')
    .mockAppLanguageI18n(jest.requireActual('../../i18n')),
);

afterEach(resetLanguages);

describe.each(languages)('$name', language => {
  beforeEach(() => useLanguages(language));

  test('the system language never decides the sheet language', () => {
    expect(i18n.resolveLanguage(language.system)).toBe('ko');
    expect(i18n.appLocaleTag()).toBe(language.locale);
  });

  test('manual history keeps its unbounded reference date and Cancel contract', async () => {
    const change = jest.fn();
    await render(
      <ManualHistoryDateControls
        disabled={false}
        dateUnknown={false}
        effectiveDate="2024-02-09"
        inline={false}
        onEffectiveDateChange={change}
        onToggleDateKnowledge={jest.fn()}
      />,
    );
    await fireEvent.press(
      screen.getByTestId('manual-history-open-date-picker'),
    );
    expect(sent()).toMatchObject({ id: 1, date: '2024-02-09' });
    expect(sent().minimum).toBeUndefined();
    expect(sent().maximum).toBeUndefined();
    expect(sent().initial).toBeUndefined();
    expectLanguage(language);
    await deliver({});
    expect(change).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByTestId('manual-history-open-date-picker'),
    );
    await deliver({ date: '2024-02-11' });
    expect(change).toHaveBeenCalledWith('2024-02-11');
  });

  test('a medical document exam date saves only a Done result', async () => {
    const setExamDate = jest.fn(() => new Promise<never>(() => {}));
    await render(
      <MedicalDocumentExamDateControl
        sourceId="synthetic-source"
        setExamDate={setExamDate}
        timeZone={() => 'Asia/Seoul'}
      />,
    );
    await fireEvent.press(
      screen.getByTestId('medical-document-exam-date-choose'),
    );
    expect(sent()).toMatchObject({ id: 1, date: '' });
    expect(sent().minimum).toBeUndefined();
    expectLanguage(language);
    await deliver({});
    expect(setExamDate).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByTestId('medical-document-exam-date-choose'),
    );
    await deliver({ date: '2035-06-04' });
    expect(setExamDate).toHaveBeenCalledWith(
      'synthetic-source',
      '2035-06-04',
      'Asia/Seoul',
    );
  });
});

test.each(['left', 'right'] as const)(
  'the native date sheet retains a shortened %s rail only for its attached window and request',
  async side => {
    const first = '17dc5743-a01b-4096-81a1-49b578af8233';
    const replacement = 'ad8d5015-e43d-431c-815d-573644709ca3';
    const { windowBounds } = dividedGeometry;
    const geometry = {
      ...dividedGeometry,
      windowObservationID: first,
      hasHinge: true,
      reservedRegions: [],
      safeAreaInsets: {
        ...dividedGeometry.safeAreaInsets,
        left: side === 'left' ? 84 : 0,
        right: 0,
      },
      navigationSide: side,
      navigationWidth: 48,
      navigationFrame: {
        x: side === 'left' ? 16 : windowBounds.width - 64,
        y: 42,
        width: 48,
        height: 700,
      },
      attachedRailReceipt: '788359e3-eaaa-44b6-adf2-343a921ea408',
    };
    const contracted = {
      ...geometry,
      navigationFrame: { ...geometry.navigationFrame, height: 48 },
      attachedRailReceipt: 'f565b032-94f4-4fa3-a574-e01a2b63e504',
    };
    const result = jest.fn();
    const view = (id: number) => (
      <NavigationGeometryProvider>
        <DateSelectionSheet
          request={{ id, date: '2026-12-14' }}
          onResult={result}
        />
      </NavigationGeometryProvider>
    );
    const tree = await render(view(1));
    const emit = (nativeEvent: object) =>
      fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        { nativeEvent },
      );
    await emit(geometry);
    expect(sent().rail.side).toBe(side);
    const baseline = sent().rail;
    await emit(contracted);
    expect(sent().rail).toEqual(baseline);
    await tree.rerender(view(2));
    expect(sent()).toMatchObject({ id: 2, rail: null });
    await emit(geometry);
    expect(sent().rail).toEqual(baseline);
    await emit({ ...geometry, hasHinge: false, navigationSide: 'bottom' });
    expect(sent().rail).toBeNull();
    await emit(geometry);
    expect(sent().rail).toEqual(baseline);
    await emit({ windowDetached: first });
    expect(sent().rail).toBeNull();
    await emit({ ...contracted, windowObservationID: replacement });
    expect(sent().rail).toBeNull();
    await emit({ ...geometry, windowObservationID: replacement });
    expect(sent().rail).toEqual(baseline);
    await emit({ ...contracted, windowObservationID: replacement });
    expect(sent().rail).toEqual(baseline);
    expect(result).not.toHaveBeenCalled();
  },
);
