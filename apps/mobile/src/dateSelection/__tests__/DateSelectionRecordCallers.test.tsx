// Record date inputs: manual history and medical document exam dates.
// These host tests read the request each caller sends to the shared native
// date sheet (range, initial day, title and copy, display language) and
// replay native results to check the screen's own contract. Synthetic dates.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ManualHistoryDateControls } from '../../manualHistory/ManualHistoryDateControls';
import { MedicalDocumentExamDateControl } from '../../medicalDocuments/MedicalDocumentExamDateControl';
import * as i18n from '../../i18n';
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
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));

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
