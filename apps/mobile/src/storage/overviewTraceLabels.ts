/** Fixed labels for At a Glance read traces (#3150). Every value here is a
 * code constant; SQL text, bindings and error messages are only matched
 * locally and never leave this module. */

/** Named statements on the card read paths. Anything else gets
 * `<verb>.<first table>`, which is still a code constant. */
const named: readonly [RegExp, string][] = [
  [
    /FROM sqlite_master WHERE type = 'table' AND name = \?/,
    'catalog.table_exists',
  ],
  [
    /^\s*SELECT id, created_at, session_id, version FROM \(/,
    'possibility.candidates',
  ],
  [
    /ORDER BY a\.created_at DESC, a\.id DESC LIMIT/,
    'possibility.candidates_strict',
  ],
  [
    /^\s*SELECT s\.id FROM conversation_artifact_sessions s\s+JOIN conversation_artifact_generation/,
    'possibility.session_owner',
  ],
  [/possibilityOriginal/, 'possibility.original'],
  [/healthSummary/, 'summary.artifact'],
  [/^\s*SELECT user_version FROM pragma_user_version/, 'schema.user_version'],
  [/FROM daily_report_heads/, 'daily.head'],
];

/** The tables on the card read paths. Any other table is reported as
 * `unregistered`, never by its name. Keep in sync with
 * `ProcessDiagnosticWitness.overviewTables`. */
export const overviewTraceTables = [
  'agent_memory_records',
  'appointments',
  'conversation_artifact_generation',
  'conversation_artifact_removed_sessions',
  'conversation_artifact_sessions',
  'conversation_artifacts',
  'conversation_completions',
  'conversation_deleted_artifacts',
  'conversation_invalid_parents',
  'conversation_invalid_summaries',
  'conversation_requests',
  'daily_report_heads',
  'generated_conversation_catalog_exclusions',
  'health_observations',
  'legacy_symptom_deleted',
  'sqlite_master',
  'summary_period_policy',
  'symptom_entries',
  'symptom_summary_periods',
  'symptom_summary_runs',
  'symptom_summary_sources',
  'visit_period_policy',
  'visit_questions',
] as const;
const registered = new Set<string>(overviewTraceTables);
export const overviewTraceVerbs = [
  'select',
  'insert',
  'update',
  'delete',
  'with',
  'pragma',
  'create',
  'begin',
  'commit',
  'rollback',
  'savepoint',
  'release',
] as const;

export function overviewQueryName(sql: string): string {
  try {
    for (const [pattern, name] of named) if (pattern.test(sql)) return name;
    const verb =
      /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|PRAGMA|CREATE|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i
        .exec(sql)?.[1]
        ?.toLowerCase();
    const table =
      /\b(?:FROM|INTO|UPDATE|TABLE(?: IF NOT EXISTS)?)\s+([A-Za-z_][A-Za-z0-9_]{0,47})\b/i
        .exec(sql)?.[1]
        ?.toLowerCase();
    return verb && table && registered.has(table)
      ? `${verb}.${table}`
      : 'unregistered';
  } catch {
    return 'unregistered';
  }
}

/** SQLite primary result codes, recovered from the fixed English text that
 * sqlite3_errmsg/sqlite3_errstr use. Official native SQLite result
 * codes are carried by the exact bridge/settlement failure. */
const sqliteText: readonly [RegExp, number][] = [
  [/database table is locked/i, 6],
  [/database is locked/i, 5],
  [/out of memory/i, 7],
  [/attempt to write a readonly database/i, 8],
  [/\binterrupted\b/i, 9],
  [/disk I\/O error/i, 10],
  [/database disk image is malformed/i, 11],
  [/database or disk is full/i, 13],
  [/unable to open database file/i, 14],
  [/database schema has changed/i, 17],
  [/constraint failed/i, 19],
  [/datatype mismatch/i, 20],
  [/bad parameter or other API misuse/i, 21],
  [/file is not a database/i, 26],
  [/no such (table|column)|syntax error|SQL logic error|no such function/i, 1],
];

export function sqliteCode(message: string): number | undefined {
  const bind = /\bbind error (\d{1,6})\b/.exec(message);
  if (bind) return Number(bind[1]);
  const numeric =
    /SQLite error code: (\d{1,6})\b|Native database transaction control failed \((\d{1,6})\)/.exec(
      message,
    );
  if (numeric) return Number(numeric[1] ?? numeric[2]);
  const native = /SQLITE_|sqlite/i.test(message);
  for (const [pattern, code] of sqliteText)
    if (pattern.test(message) && (code !== 9 || native)) return code;
  return native ? 0 : undefined;
}

/** Exact code-constant failure messages on the card read paths, and the
 * typed reasons that saved Visit questions already carry. */
const reasons: Readonly<Record<string, string>> = {
  'Report database owner is unavailable.': 'db_owner_unavailable',
  'Report owner is unavailable.': 'owner_unavailable',
  'Report owner was retired.': 'owner_retired',
  'Report owner was retired before display.': 'owner_retired_display',
  'The exact stored report could not be confirmed.': 'exact_unconfirmed',
  'The stored answer has no supported report structure.':
    'unsupported_structure',
  'No saved report can be shown.': 'none_displayable',
  'The earlier report owner was retired.': 'earlier_owner_retired',
  'Startup report display owner retired.': 'startup_owner_retired',
  'The saved Summary owner retired.': 'summary_owner_retired',
  'The encrypted database is not open.': 'db_not_open',
  'Conversation archive database owner retired.': 'archive_owner_retired',
  'A stored record is invalid.': 'stored_record_invalid',
};
const visitReasons = new Set([
  'invalid_question',
  'stale_artifact',
  'changed_generated_source',
  'unverifiable_legacy_period',
  'missing_citation_source',
  'changed_saved_questions',
  'health_context_reader_unavailable',
  'changed_health_context',
]);

/** Every `s=` token a trace can carry; the native witness accepts no other. */
export const overviewTraceReasons = [
  ...new Set([
    ...Object.values(reasons),
    ...visitReasons,
    'original_retired',
    'unsaved',
    'not_displayable',
    'unregistered',
  ]),
];

/** Errors from another realm (a native bridge, a test database) are not
 * `instanceof Error`; read their fields structurally, never the stack. */
export function errorFields(error: unknown) {
  const value = error as { name?: unknown; message?: unknown } | null;
  return value && typeof value === 'object'
    ? {
        name: typeof value.name === 'string' ? value.name : undefined,
        message: typeof value.message === 'string' ? value.message : undefined,
      }
    : undefined;
}

export function failureReason(error: unknown): string | undefined {
  try {
    const reason = (error as { reason?: unknown } | null)?.reason;
    if (typeof reason === 'string' && visitReasons.has(reason)) return reason;
    const message = errorFields(error)?.message;
    if (message !== undefined) return reasons[message];
  } catch {
    // Unknown shapes have no reason token.
  }
  return undefined;
}

/** The exception kind only: a built-in constructor name or a known library
 * error name. Never the message. */
export function failureKind(error: unknown): string {
  try {
    const fields = errorFields(error);
    if (fields?.name !== undefined || fields?.message !== undefined) {
      const name = fields.name ?? '';
      if (
        /^(Error|TypeError|RangeError|SyntaxError|ReferenceError|AbortError|ZodError)$/.test(
          name,
        )
      )
        return name.toLowerCase();
      if (failureReason(error)) return 'error';
      return 'error_other';
    }
    return typeof error === 'string' ? 'string' : 'non_error';
  } catch {
    return 'unknown';
  }
}
