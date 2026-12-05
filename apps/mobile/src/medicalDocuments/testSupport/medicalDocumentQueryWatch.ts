import type { SqlDatabase, SqlExecutor } from '@orot/storage';

const DOCUMENT_QUERY = /'medical_document'/;
const SAVE_CONTEXT_QUERY = /AS (?:span_json|read_by_report)\b/;

/**
 * Counts SQL that reads imported medical documents on one database handle and
 * can make those reads fail: `display` fails every document read, `save`
 * fails only the save-time document context read.
 */
export function watchMedicalDocumentQueries(database: SqlDatabase) {
  const state = { count: 0, fail: undefined as 'display' | 'save' | undefined };
  const guard = (query: string) => {
    if (!DOCUMENT_QUERY.test(query)) return;
    state.count++;
    if (
      state.fail === 'display' ||
      (state.fail === 'save' && SAVE_CONTEXT_QUERY.test(query))
    )
      throw new Error('Synthetic document read failure.');
  };
  const wrap = <T extends SqlExecutor>(executor: T): T => ({
    ...executor,
    execute(query, parameters) {
      guard(query);
      return executor.execute(query, parameters);
    },
  });
  const execute = database.execute.bind(database);
  const transaction = database.transaction.bind(database);
  jest.spyOn(database, 'execute').mockImplementation((query, parameters) => {
    guard(query);
    return execute(query, parameters);
  });
  jest
    .spyOn(database, 'transaction')
    .mockImplementation(work => transaction(tx => work(wrap(tx))));
  return state;
}
