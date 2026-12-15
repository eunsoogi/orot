import { act, render, screen, within } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import RecordingExportPanel from '../RecordingExportPanel';
import {
  createServices,
  original,
  source,
} from '../testSupport/recordingExportTestFixtures';

test('keeps accessible export descriptions visible outside their buttons', async () => {
  const initial = Dimensions.get('window');
  const { transcriptService, exportService } = createServices([original]);
  try {
    await act(async () =>
      Dimensions.set({ window: { ...initial, width: 390, fontScale: 3.571 } }),
    );
    const view = await render(
      <RecordingExportPanel
        recordingSourceId={source.id}
        transcriptService={transcriptService}
        exportService={exportService}
      />,
    );
    const options = [
      {
        kind: 'audio',
        title: '원본 음성 내보내기',
        description: '녹음한 원본 음성 파일을 선택한 앱으로 공유해요.',
      },
      {
        kind: 'transcript',
        title: '최신 전사 텍스트 내보내기',
        description: '최신 전사 텍스트를 선택한 앱으로 공유해요.',
      },
    ];
    for (const { kind, title, description } of options) {
      const action = await screen.findByTestId('recording-export-' + kind);
      expect(screen.getByRole('button', { name: title })).toBe(action);
      expect(within(action).getByText(title)).toBeVisible();
      expect(within(action).queryByText(description)).toBeNull();
      expect(screen.getByText(description)).toBeVisible();
      expect(action).toHaveStyle({
        flexDirection: 'column',
        alignItems: 'stretch',
      });
      expect(
        action
          .queryAll(node => typeof node.props.symbolName === 'string')
          .map(symbol => symbol.props.symbolName),
      ).toEqual([
        kind === 'audio' ? 'waveform' : 'doc.text',
        'square.and.arrow.up',
        'chevron.right',
      ]);
    }
    await act(async () =>
      Dimensions.set({ window: { ...initial, fontScale: 1 } }),
    );
    expect(screen.getByTestId('recording-export-audio')).toHaveStyle({
      flexDirection: 'row',
    });
    for (const { title, description } of options) {
      const action = screen.getByRole('button', { name: title });
      expect(within(action).getByText(description)).toBeVisible();
    }
    await view.unmount();
  } finally {
    await act(async () => Dimensions.set({ window: initial }));
  }
});
