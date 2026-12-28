import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
type Fixture = Awaited<ReturnType<typeof setup>>;
type Body = Fixture['saved'];
export const marker = 'Synthetic damaged text';
export const intactMarker = 'Synthetic intact text';
export const unreadable = {
  'text cut off': (body: Body) => JSON.stringify(body).slice(0, -40),
  'no source list': (body: Body) =>
    JSON.stringify({ ...body, sources: undefined }),
  'no provider': (body: Body) =>
    JSON.stringify({ ...body, providerId: undefined }),
};
export const incomplete = {
  'a broken section': (body: Body) =>
    JSON.stringify({
      ...body,
      analysis: { ...body.analysis, hypotheses: [{ title: marker }] },
    }),
  'a broken source': (body: Body) =>
    JSON.stringify({ ...body, sources: [{ kind: 'unknown' }] }),
};
export const kinds = ['possibilities', 'health_summary'] as const;
export type SummaryKind = (typeof kinds)[number];
type Damage = (body: Body) => string;
export const damageCases = (damages: Record<string, Damage>) =>
  kinds.flatMap(kind =>
    Object.entries(damages).map(([name, damage]) => ({ kind, name, damage })),
  );

function bodyFor(f: Fixture, kind: SummaryKind, id: string, text: string) {
  const hypotheses = f.saved.analysis.hypotheses.map(item => ({
    ...item,
    title: text,
    summary: text,
    uncertainty: text,
  }));
  return {
    ...f.saved,
    id,
    analysis:
      kind === 'possibilities'
        ? { hypotheses }
        : { ...f.saved.analysis, hypotheses },
  };
}

/** The characterization's unadmitted physical row and a real previously saved
 * row damaged later are distinct. Neither uses a fake summary reader. */
export async function seedDamagedSummary(
  kind: SummaryKind,
  damage: Damage,
  origin: 'raw' | 'saved',
  beforeDamage?: (f: Fixture) => Promise<void>,
) {
  const f = await setup(':memory:');
  try {
    const body = bodyFor(f, kind, 'damaged', marker);
    await f.summaryStorage.append(bodyFor(f, kind, 'intact', intactMarker));
    const stored = damage(body);
    if (origin === 'saved') {
      await f.summaryStorage.append(body);
      await beforeDamage?.(f);
      await f.db.execute(
        'UPDATE symptom_summary_runs SET result_json=? WHERE id=?',
        [stored, body.id],
      );
    } else {
      await f.db.execute(
        'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
        [body.id, body.createdAt, body.modelName, stored],
      );
    }
    return { ...f, body, stored };
  } catch (error) {
    f.close();
    throw error;
  }
}
