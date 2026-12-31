import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import type { RecordSource } from '../../storage/testSupport/correctedSentences';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';

export const action = '원본 질병 가능성을 기억에 보관하기';
export const narrative = 'Synthetic comparison of supported possibilities.';
export const selectReport = async (key: string) =>
  fireEvent.press(await screen.findByTestId(`generated-report-${key}`));
export function setForegroundFixture() {
  const descriptor = Object.getOwnPropertyDescriptor(AppState, 'currentState');
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  return () => {
    if (descriptor) Object.defineProperty(AppState, 'currentState', descriptor);
  };
}

export async function fixture(
  path: string,
  guarded = false,
  source?: (f: Awaited<ReturnType<typeof setup>>) => Promise<RecordSource>,
) {
  const f = await setup(path);
  const captured = await source?.(f);
  const analysis = {
    hypotheses: f.saved.analysis.hypotheses.map(item => ({
      ...item,
      title: 'Synthetic possibility',
      summary: narrative,
      uncertainty: 'Synthetic uncertainty, not a diagnosis.',
      ...(captured
        ? { supportingEvidence: [captured.reference], contraryEvidence: [] }
        : {}),
    })),
  };
  const original = {
    ...f.saved,
    id: 'original',
    analysis,
    ...(captured ? { sources: [captured] } : {}),
  };
  await f.summaryStorage.append(original);
  await f.summaryStorage.append({ ...original, id: 'lookalike' });
  await f.summaryStorage.append({ ...f.saved, id: 'different-kind' });
  await f.save('same-looking-turn', {
    answer: narrative,
    entryIntent: 'possibilities',
  });
  const database = guarded ? guardedNativeDatabase(f.db) : f.db;
  let owns = true;
  const reader = createGeneratedReportReader(
    database,
    {
      data: async () => ({ readHealthContext: f.read }) as AiFeatureLocalData,
      records: async () => f.repository,
    },
    guarded ? owner => owner === database && owns : undefined,
  );
  return {
    f,
    original,
    reader,
    database,
    retire: () => {
      owns = false;
    },
  };
}

export const kept = '보고서 링크를 기억에 보관했어요.';
export type Presentation = 'inline' | 'pushed';
export async function mountOriginal(
  mode: Presentation,
  reader: Awaited<ReturnType<typeof fixture>>['reader'],
) {
  if (mode === 'inline') {
    const view = await render(
      <GeneratedReportBrowser open={async () => reader} />,
    );
    await fireEvent.press(screen.getByTestId('generated-report-open'));
    await selectReport('summary:original');
    return view;
  }
  jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
  const row = (await reader.list()).find(
    item => item.key === 'summary:original',
  )!;
  return render(
    <NavigationMotionContext.Provider value>
      <GeneratedReportDetailDestination row={row} active />
    </NavigationMotionContext.Provider>,
  );
}
