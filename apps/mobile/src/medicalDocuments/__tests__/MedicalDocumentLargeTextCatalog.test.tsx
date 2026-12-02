import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet, Text } from 'react-native';
import { MeasuredCatalogRow } from '../MeasuredCatalogRow';
import { MedicalDocumentLibraryGrid } from '../MedicalDocumentLibraryGrid';
import type { MedicalDocumentSourceRecord } from '../medicalDocumentImportService';

test('maximum text keeps same-prefix titles fully wrapped and opens each selected source', async () => {
  const window = Dimensions.get('window');
  const display = Dimensions.get('screen');
  const size = {
    ...window,
    width: 402,
    height: 874,
    scale: 3,
    fontScale: 3.571,
  };
  Dimensions.set({ window: size, screen: size });
  try {
    const rows: MedicalDocumentSourceRecord[] = ['1.jpeg', '0.pdf'].map(
      (suffix, index) => ({
        id: 'source-' + index,
        sourceKind: 'medical_document',
        title: 'Synthetic navigation document ' + suffix,
        ingestedAt: '2035-01-01T00:00:00Z',
        contentHash: 'sha256:' + 'a'.repeat(64),
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      }),
    );
    const open = jest.fn();
    await render(
      <MedicalDocumentLibraryGrid
        documents={rows}
        disabled={false}
        onOpenDocument={open}
        viewport={{ height: 400, y: 0 }}
      />,
    );
    for (const [index, row] of rows.entries()) {
      const tile = screen.getByTestId('medical-document-source-' + index);
      expect(tile).toHaveStyle({ width: size.width });
      expect(StyleSheet.flatten(tile.props.style).height).toBeUndefined();
      expect(
        within(tile).getByText(row.title!).props.numberOfLines,
      ).toBeUndefined();
      await fireEvent.press(tile);
    }
    expect(open.mock.calls).toEqual(rows.map(row => [row.id]));
  } finally {
    await act(() => Dimensions.set({ window, screen: display }));
  }
});

test('variable-height rows admit previews only while their measured bounds intersect the viewport', async () => {
  const row = (y: number) => (
    <MeasuredCatalogRow viewport={{ y, height: 120 }}>
      {visible => <Text>{visible ? 'visible' : 'hidden'}</Text>}
    </MeasuredCatalogRow>
  );
  const view = await render(row(0));
  await fireEvent(screen.getByText('hidden'), 'layout', {
    nativeEvent: { layout: { y: 300, height: 160 } },
  });
  expect(screen.getByText('hidden')).toBeTruthy();
  await view.rerender(row(459));
  expect(screen.getByText('visible')).toBeTruthy();
  await view.rerender(row(460));
  expect(screen.getByText('hidden')).toBeTruthy();
});
