import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import { MedicalDocumentSourceLibrary } from '../../medicalDocuments/MedicalDocumentSourceView';

jest.mock('../../medicalDocuments/MedicalDocumentThumbnailHost', () => ({
  MedicalDocumentThumbnailHost: ({ sourceId }: { sourceId: string }) => {
    const { View } = require('react-native');
    return <View testID={`preview-${sourceId}`} />;
  },
}));

test('a populated gallery waits for the rotated viewport before admitting thumbnails', async () => {
  const window = Dimensions.get('window');
  const screenDimensions = Dimensions.get('screen');
  const setDimensions = (width: number, height: number) => {
    const size = { width, height, scale: 2, fontScale: 1 };
    Dimensions.set({ window: size, screen: size });
  };
  const rows: MedicalDocumentSourceRecord[] = Array.from(
    { length: 36 },
    (_, index) => ({
      id: `synthetic-gallery-${index}`,
      title: `Synthetic gallery ${index}.jpeg`,
      ingestedAt: '2035-01-01T00:00:00Z',
      sourceKind: 'medical_document',
      contentHash: `sha256:${'a'.repeat(64)}`,
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    }),
  );
  const layout = (width: number, height: number) =>
    fireEvent(screen.getByTestId('medical-document-library-scroll'), 'layout', {
      nativeEvent: { layout: { width, height } },
    });
  // Each picture must be in the tile of its own document, over its icon and file name.
  const preview = (index: number) =>
    within(
      screen.getByTestId(`medical-document-source-${index}`),
    ).queryByTestId(`preview-synthetic-gallery-${index}`);
  try {
    setDimensions(390, 844);
    await render(
      <MedicalDocumentSourceLibrary
        documents={rows}
        loading={false}
        openingSource={false}
        message={null}
        onOpenDocument={jest.fn()}
        thumbnailScope={{
          admits: row => rows.includes(row),
        }}
      />,
    );
    await layout(390, 720);
    expect(preview(0)).toBeVisible();
    expect(preview(12)).toBeVisible();

    // Window geometry can update before the native scroll host reports its new layout.
    await act(() => setDimensions(844, 390));
    expect(screen.getByText('Synthetic gallery 12.jpeg')).toBeVisible();
    expect(preview(12)).toBeNull();

    await layout(844, 390);
    expect(preview(0)).toBeVisible();
    expect(preview(12)).toBeNull();
  } finally {
    await act(() => Dimensions.set({ window, screen: screenDimensions }));
  }
});
