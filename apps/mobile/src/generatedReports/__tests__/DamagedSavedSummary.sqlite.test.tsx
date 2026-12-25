import { fireEvent, render, screen } from '@testing-library/react-native';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { createGeneratedReportReader } from '../readers';

type Fixture = Awaited<ReturnType<typeof setup>>;
type Body = Fixture['saved'];
const marker = 'Synthetic damaged text';

const unreadable = {
  'text cut off': (body: Body) => JSON.stringify(body).slice(0, -40),
  'no source list': (body: Body) =>
    JSON.stringify({ ...body, sources: undefined }),
  'no provider': (body: Body) =>
    JSON.stringify({ ...body, providerId: undefined }),
};
const incomplete = {
  'a broken section': (body: Body) =>
    JSON.stringify({
      ...body,
      analysis: { ...body.analysis, hypotheses: [{ title: marker }] },
    }),
  'a broken source': (body: Body) =>
    JSON.stringify({ ...body, sources: [{ kind: 'unknown' }] }),
};
const kinds = ['possibilities', 'health_summary'] as const;

/** Store the damaged row beside an intact one and open the real Records list. */
async function openRecords(
  kind: (typeof kinds)[number],
  damage: (body: Body) => string,
  check: () => Promise<void>,
) {
  const f = await setup(':memory:');
  try {
    const hypotheses = f.saved.analysis.hypotheses.map(item => ({
      ...item,
      title: marker,
      summary: marker,
      uncertainty: marker,
    }));
    const body = {
      ...f.saved,
      id: 'damaged',
      analysis:
        kind === 'possibilities'
          ? { hypotheses }
          : { ...f.saved.analysis, hypotheses },
    };
    await f.summaryStorage.append({ ...body, id: 'intact' });
    const stored = damage(body);
    // The save path refuses such a body, so write the stored row directly.
    await f.db.execute(
      'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
      [body.id, body.createdAt, body.modelName, stored],
    );
    const reader = createGeneratedReportReader(f.db, {
      data: async () => ({ readHealthContext: f.read }) as AiFeatureLocalData,
      records: async () => f.repository,
    });
    const view = await render(
      <GeneratedReportBrowser open={async () => reader} />,
    );
    try {
      await fireEvent.press(screen.getByTestId('generated-report-open'));
      expect(
        await screen.findByTestId('generated-report-summary:intact'),
      ).toBeTruthy();
      await check();
    } finally {
      await view.unmount();
    }
    // Reading never repairs, rewrites or removes the damaged row.
    expect(
      (
        await f.db.execute(
          'SELECT result_json FROM symptom_summary_runs WHERE id = ?',
          [body.id],
        )
      ).rows,
    ).toEqual([{ result_json: stored }]);
  } finally {
    f.close();
  }
}

/** Records cannot tell what an unreadable body is, so it lists no row for it. */
test.each(
  kinds.flatMap(kind =>
    Object.entries(unreadable).map(([name, damage]) => ({
      kind,
      name,
      damage,
    })),
  ),
)('Records leaves out a saved $kind row with $name', ({ kind, damage }) =>
  openRecords(kind, damage, async () => {
    expect(screen.queryByTestId('generated-report-summary:damaged')).toBeNull();
  }),
);

/** The row stays listed, and opening it shows the unavailable notice, no text. */
test.each(
  kinds.flatMap(kind =>
    Object.entries(incomplete).map(([name, damage]) => ({
      kind,
      name,
      damage,
    })),
  ),
)(
  'Records lists a saved $kind row with $name but no text',
  ({ kind, damage }) =>
    openRecords(kind, damage, async () => {
      await fireEvent.press(
        screen.getByTestId('generated-report-summary:damaged'),
      );
      expect(
        await screen.findByText(/현재 열람할 수 없는 저장 결과예요/u),
      ).toBeTruthy();
      expect(screen.queryByText(marker)).toBeNull();
    }),
);
