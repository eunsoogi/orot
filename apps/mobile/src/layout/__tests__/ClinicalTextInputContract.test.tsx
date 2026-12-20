import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import HistoryForm from '../../manualHistory/ManualHistoryForm';
import { ExternalMedicalEvidencePresentation } from '../../externalMedicalEvidence/ExternalMedicalEvidencePresentation';
import { getExternalMedicalEvidenceCopy } from '../../externalMedicalEvidence/copy';
import { appColors } from '../appColors';

test('correction retains the same native multiline field and its route-owned growth and draft text', async () => {
  const onDraftChange = jest.fn();
  const onSave = jest.fn(async () => undefined);
  const onClose = jest.fn();
  const make = (saving: boolean) => (
    <HistoryForm
      isCorrection
      saving={saving}
      onDraftChange={onDraftChange}
      onSave={onSave}
      onClose={onClose}
    />
  );
  const view = await render(make(false));
  const summary = screen.getByTestId('manual-history-details-input');
  const title = screen.getByTestId('manual-history-title-input');
  const reason = screen.getByTestId('manual-history-correction-note-input');
  expect(summary).toHaveProp('multiline', true);
  expect(summary).toHaveProp('scrollEnabled', false);
  expect(summary).toHaveProp('returnKeyType', 'done');
  expect(summary).toHaveProp('submitBehavior', 'blurAndSubmit');
  expect(summary).toHaveStyle({ minHeight: 96, textAlignVertical: 'top' });
  await fireEvent.changeText(title, 'Synthetic title');
  await fireEvent.changeText(summary, 'Line one\nLine two');
  await fireEvent.changeText(reason, 'Synthetic correction');
  await fireEvent(summary, 'contentSizeChange', {
    nativeEvent: { contentSize: { width: 220, height: 144 } },
  });
  expect(screen.getByTestId('manual-history-details-input')).toBe(summary);
  expect(summary).toHaveStyle({ minHeight: 144, textAlignVertical: 'top' });
  expect(onDraftChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: 'Synthetic title',
      details: 'Line one\nLine two',
      correctionNote: 'Synthetic correction',
    }),
  );
  await view.rerender(make(true));
  expect(summary).toHaveProp('editable', false);
  expect(summary).toHaveDisplayValue('Line one\nLine two');
  expect(onSave).not.toHaveBeenCalled();
});

test('evidence preserves exact query focus, blur, editability and explicit search', async () => {
  const search = jest.fn();
  const focus = jest.fn();
  const blur = jest.fn();
  const noop = () => undefined;
  const copy = getExternalMedicalEvidenceCopy();
  function Harness({ loading = false }: { loading?: boolean }) {
    const [value, set] = useState('');
    const [focused, setFocused] = useState(false);
    return (
      <ExternalMedicalEvidencePresentation
        copy={copy}
        showBack={false}
        onBack={noop}
        query={value}
        onQueryChange={set}
        inputFocused={focused}
        onInputFocus={() => {
          setFocused(true);
          focus();
        }}
        onInputBlur={() => {
          setFocused(false);
          blur();
        }}
        state={{ status: loading ? 'loading' : 'idle' }}
        onSearch={() => search(value)}
        onSelectPublication={noop}
        onOpenArticle={noop}
      />
    );
  }
  const view = await render(<Harness />);
  const query = screen.getByTestId('external-evidence-query');
  const field = screen.getByTestId('external-evidence-query-field');
  expect(query).toHaveProp('maxLength', 240);
  expect(field).toHaveStyle({ backgroundColor: appColors.surface });
  await fireEvent(query, 'focus');
  expect(focus).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('external-evidence-query')).toBe(query);
  expect(field).toHaveStyle({ backgroundColor: appColors.primarySoft });
  await fireEvent.changeText(query, 'Synthetic query');
  await fireEvent(query, 'blur');
  expect(blur).toHaveBeenCalledTimes(1);
  expect(field).toHaveStyle({ backgroundColor: appColors.surface });
  expect(search).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('external-evidence-search'));
  expect(search).toHaveBeenCalledWith('Synthetic query');
  await view.rerender(<Harness loading />);
  expect(query).toHaveProp('editable', false);
  expect(query).toHaveDisplayValue('Synthetic query');
});
