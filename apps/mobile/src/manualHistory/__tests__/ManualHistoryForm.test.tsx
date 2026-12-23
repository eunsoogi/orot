import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import ManualHistoryForm from '../ManualHistoryForm';
import { manualHistorySupportsInlineDateControls } from '../ManualHistoryFormLayout';
import type { ManualHistoryScreenFormDraft } from '../types';
import { createManualHistoryTestRepository } from '../../../test-support/manualHistoryTestRepository';
import {
  manualHistoryCorrectionDraft,
  useManualHistoryDraftState,
} from '../useManualHistoryDraftState';

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
const setFontScale = (fontScale: number) => {
  const size = { ...originalWindow, width: 960, fontScale };
  return act(() => Dimensions.set({ window: size, screen: size }));
};

afterEach(() =>
  act(() => Dimensions.set({ window: originalWindow, screen: originalScreen })),
);

/** The app opens this form only to correct a saved record. */
async function renderForm(initialValue?: ManualHistoryScreenFormDraft) {
  const onSave = jest.fn(async () => undefined);
  await render(
    <ManualHistoryForm
      isCorrection
      initialValue={initialValue}
      saving={false}
      onSave={onSave}
      onDraftChange={jest.fn()}
      onClose={jest.fn()}
    />,
  );
  return onSave;
}

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (field: 'title' | 'details', text: string) =>
  fireEvent.changeText(
    screen.getByTestId('manual-history-' + field + '-input'),
    text,
  );
const anchor = () =>
  screen.getByTestId('date-selection-sheet-anchor', {
    includeHiddenElements: true,
  });
const closeSheet = (date?: string) =>
  fireEvent(anchor(), 'onResult', {
    nativeEvent: { id: anchor().props.request.id, ...(date ? { date } : {}) },
  });

test.each([
  ['diagnosis_history', '진단 또는 과거 병력'],
  ['procedure', '시술 또는 수술'],
  ['medication_context', '복용약 관련 내용'],
  ['note', '자유 메모'],
] as const)('offers and saves the %s kind', async (kind, label) => {
  const onSave = await renderForm();
  await press('manual-history-kind-' + kind);
  expect(screen.getByText('✓ ' + label)).toBeTruthy();
  await type('title', 'Synthetic title');
  await type('details', 'Synthetic details.');
  await press('manual-history-date-unknown');
  await press('manual-history-save');
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ kind }));
});

const savedProcedure = () =>
  createManualHistoryTestRepository().create({
    kind: 'procedure',
    title: 'Synthetic saved title',
    details: 'Synthetic saved details.',
    effectiveDate: { status: 'known', date: '2024-05-10' },
  });

test('a correction starts from every saved value and saves its note', async () => {
  const onSave = await renderForm(
    manualHistoryCorrectionDraft(await savedProcedure()),
  );
  await fireEvent.changeText(
    screen.getByTestId('manual-history-correction-note-input'),
    'Corrected wording only.',
  );
  await press('manual-history-save');
  expect(onSave).toHaveBeenCalledWith({
    kind: 'procedure',
    title: 'Synthetic saved title',
    details: 'Synthetic saved details.',
    effectiveDate: { status: 'known', date: '2024-05-10' },
    correctionNote: 'Corrected wording only.',
  });
});

test('the draft of one record is never offered for another', async () => {
  const record = await savedProcedure();
  const draft = {
    ...manualHistoryCorrectionDraft(record)!,
    title: 'Synthetic unsaved title',
  };
  const { result } = await renderHook(() => useManualHistoryDraftState(false));
  await act(() => result.current.recordDraft('first', draft, record));
  expect(result.current.getDraft('first')).toEqual(draft);
  expect(result.current.getDraft('second')).toBeUndefined();
});

test('dismissing the date sheet keeps the prior date and Done commits a date-only value', async () => {
  await renderForm();
  await press('manual-history-open-date-picker');
  // The shared sheet also receives the app language and its copy.
  expect(anchor().props.request).toEqual({
    id: 1,
    date: '',
    locale: 'ko-KR',
    rail: null,
    copy: expect.objectContaining({ title: '기준일', done: '완료' }),
  });
  await closeSheet();
  expect(screen.getByText('달력에서 날짜 선택')).toBeTruthy();
  await press('manual-history-open-date-picker');
  await closeSheet('2024-02-29');
  expect(screen.getByText('2024-02-29')).toBeTruthy();
  await press('manual-history-open-date-picker');
  expect(anchor().props.request.date).toBe('2024-02-29');
  await closeSheet();
  expect(screen.getByText('2024-02-29')).toBeTruthy();
  const originalAnchor = anchor();
  await press('manual-history-date-unknown');
  expect(screen.queryByTestId('manual-history-open-date-picker')).toBeNull();
  await press('manual-history-date-unknown');
  expect(anchor()).toBe(originalAnchor);
  expect(screen.getByText('달력에서 날짜 선택')).toBeTruthy();
});

test.each([
  {
    label: 'a chosen date',
    choose: async () => {
      await press('manual-history-open-date-picker');
      await closeSheet('2024-02-09');
    },
    effectiveDate: { status: 'known', date: '2024-02-09' },
  },
  {
    label: 'an explicitly unknown date',
    choose: () => press('manual-history-date-unknown'),
    effectiveDate: { status: 'unknown' },
  },
])(
  'saves nothing until the date is known or unknown, then $label',
  async ({ choose, effectiveDate }) => {
    const onSave = await renderForm();
    await type('title', 'Synthetic dated history');
    await type('details', 'Synthetic details.');
    await press('manual-history-save');
    expect(
      screen.getByText(
        '올바른 기준일을 입력하거나 기준일 모름을 선택해 주세요.',
      ),
    ).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
    await choose();
    await press('manual-history-save');
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ effectiveDate }),
    );
    expect(screen.queryByTestId('manual-history-validation-error')).toBeNull();
  },
);

test('the details field grows in the page and an empty form shows a themed error', async () => {
  const onSave = await renderForm();
  const details = screen.getByTestId('manual-history-details-input');
  expect(details.props.scrollEnabled).toBe(false);
  await fireEvent(details, 'contentSizeChange', {
    nativeEvent: { contentSize: { height: 340, width: 200 } },
  });
  expect(StyleSheet.flatten(details.props.style).minHeight).toBeGreaterThan(
    339,
  );
  // The date is settled, so only the empty title and details can stop this save.
  await press('manual-history-date-unknown');
  await press('manual-history-save');
  const error = screen.getByTestId('manual-history-validation-error');
  expect(error).toHaveTextContent('제목과 상세 내용을 입력해 주세요.');
  expect(error.props.accessibilityLiveRegion).toBe('assertive');
  expect(StyleSheet.flatten(error.props.style).color).toEqual(appColors.danger);
  expect(onSave).not.toHaveBeenCalled();
});

test('keeps date controls stacked until the measured form lane supports both controls', () => {
  expect(manualHistorySupportsInlineDateControls(759, 1)).toBe(false);
  expect(manualHistorySupportsInlineDateControls(760, 1)).toBe(true);
  expect(manualHistorySupportsInlineDateControls(1140, 1.5)).toBe(true);
  expect(manualHistorySupportsInlineDateControls(920, 1.5)).toBe(false);
  expect(manualHistorySupportsInlineDateControls(Number.NaN, 1)).toBe(false);
  expect(manualHistorySupportsInlineDateControls(920, 0)).toBe(false);
});

test('reflows inside the measured lane without losing the typed text', async () => {
  await setFontScale(1);
  await renderForm();
  const measure = (width: number) =>
    fireEvent(screen.getByTestId('manual-history-form'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } },
    });
  const direction = () =>
    StyleSheet.flatten(
      screen.getByTestId('manual-history-date-controls').props.style,
    )?.flexDirection;
  await measure(960);
  expect(direction()).toBe('row');
  await type('title', 'Synthetic measured form title');
  await type('details', 'Synthetic details stay while the lane narrows.');
  await setFontScale(1.5);
  expect(direction()).toBeUndefined();
  await measure(560);
  expect(direction()).toBeUndefined();
  await measure(960);
  expect(direction()).toBeUndefined();
  expect(screen.getByDisplayValue('Synthetic measured form title')).toBe(
    screen.getByTestId('manual-history-title-input'),
  );
  expect(
    screen.getByDisplayValue('Synthetic details stay while the lane narrows.'),
  ).toBe(screen.getByTestId('manual-history-details-input'));
  await setFontScale(1);
  await measure(960);
  expect(direction()).toBe('row');
});
