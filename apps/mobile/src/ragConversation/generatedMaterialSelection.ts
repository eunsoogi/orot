import { dailyReportConversationPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { protectedDatabaseOwnerIdentity } from '../storage/protectedReadEpoch';
import { captureIndependentReadRevision } from '../storage/protectedReadRevision';
import {
  readSavedBookmarkStamps,
  type SavedBookmarkStamp,
} from '../storage/savedBookmarkIncarnations';
import { readBookmarksClosedToQuestions } from '../storage/bookmarksClosedToQuestions';
import { currentRecordingProtection } from './conversationRecordingPickerPage';
import { selectedReferenceRecheck } from './selectedReferenceRecheck';
import { listSavedPatternAttachments } from '../storage/savedPatternAttachment';
import { pickSavedPatternAttachment } from './pickSavedPatternAttachment';

type PatternPreview = Readonly<{ kind: 'health_pattern'; savedAt: string }>;
type Preview =
  Readonly<Pick<SavedBookmarkStamp, 'kind' | 'savedAt'>> | PatternPreview;

// Only the existing protected list can nominate rows. The caller owns the
// draft lifetime (including dismissal and lock); no raw artifact ID is a pick.
export async function generatedMaterialSelection(
  database: SqlDatabase,
  current: () => boolean,
) {
  const identity = protectedDatabaseOwnerIdentity(database);
  const available = async () =>
    current() && (await currentRecordingProtection()) && current();
  if (!identity || !(await available())) return;
  const owner = identity;
  const storage = createConversationArtifactStorage(
    database,
    db => db === database && current(),
  );
  const catalog = captureIndependentReadRevision(database);
  if (!catalog) return;
  const visible = await storage.listSavedGeneratedReportReferences();
  if (!catalog.current() || !(await available())) return;
  const stamps = await readSavedBookmarkStamps(database);
  const shownOnly = await readBookmarksClosedToQuestions(database, stamps);
  if (!(await available()) || !catalog.current()) return;
  const choices = new Map<Preview, SavedBookmarkStamp>();
  for (const row of visible) {
    const kind = row.reportKind ?? 'daily';
    if (
      kind === 'health_summary_section' ||
      kind === 'conversation_disease_possibilities'
    )
      continue;
    const stamp = stamps.find(
      item =>
        item.kind === kind &&
        item.id === row.artifactId &&
        item.savedAt === row.savedAt,
    );
    if (stamp && !shownOnly.has(stamp.id))
      choices.set(Object.freeze({ kind, savedAt: stamp.savedAt }), stamp);
  }

  // Resolve only the explicitly tapped original. Keep the fingerprint in
  // this closure, never the body, and expose no transport authorization.
  // Null: the original is gone. Undefined: a lock or a write that overtook the
  // read leaves that open, and a later check may still find it unchanged.
  async function resolve(stamp: SavedBookmarkStamp, project = false) {
    if (!(await available())) return;
    const read = captureIndependentReadRevision(database);
    if (!read) return;
    const live = () => current() && read.current();
    const gone = async () => ((await available()) && live() ? null : undefined);
    const { kind, id } = stamp;
    const exact = (await readSavedBookmarkStamps(database)).find(
      item =>
        item.kind === kind &&
        item.id === id &&
        item.incarnation === stamp.incarnation &&
        item.savedAt === stamp.savedAt,
    );
    if (!exact || !live()) return gone();
    // A source can also go after the pick; the saved text is then not sent.
    if ((await readBookmarksClosedToQuestions(database, [exact])).size)
      return gone();
    let original: unknown;
    let content: string | undefined;
    let parent:
      import('./conversationObserver').SelectedMaterialIdentity | undefined;
    switch (kind) {
      case 'daily': {
        const saved = await storage.readSavedGeneratedReportReference(id, live);
        if (saved)
          parent = {
            sourceId: saved.runId,
            revision: saved.fingerprint,
            type: 'daily_report',
          };
        original = saved;
        if (project && saved)
          content = JSON.stringify({
            kind,
            sections: dailyReportConversationPresentation(saved).sections.map(
              ({ title, content: body }) => ({ title, content: body }),
            ),
          });
        break;
      }
      case 'health_summary':
      case 'disease_possibilities': {
        const saved =
          kind === 'health_summary'
            ? await storage.readSavedHealthSummaryReference(id, live)
            : await storage.readSavedDiseasePossibilitiesReference(id, live);
        if (saved)
          parent =
            'reference' in saved
              ? {
                  sourceId: saved.reference.summaryId,
                  revision: saved.archivedSummaryRevision!,
                  type: 'symptom_summary',
                }
              : {
                  sourceId: id,
                  revision: fingerprint(saved),
                  type: 'disease_possibilities',
                };
        original = saved;
        if (project && saved)
          content = JSON.stringify({
            kind,
            sections: saved.analysis.hypotheses.map(
              ({ title, summary, uncertainty, missingData }) => ({
                title,
                summary,
                uncertainty,
                missingData,
              }),
            ),
            incompleteEvidence: saved.analysis.incompleteEvidence,
            omittedUnsupportedContent: saved.analysis.omittedUnsupportedContent,
          });
        break;
      }
      case 'visit_questions': {
        const saved = await storage.readSavedVisitQuestionReference(
          id,
          live,
          revision => {
            parent = { sourceId: id, revision, type: 'conversation_turn' };
          },
        );
        original = saved;
        if (project && saved)
          content = JSON.stringify({
            kind,
            questions: saved.map(({ questionText, rationale }) => ({
              questionText,
              rationale,
            })),
          });
        break;
      }
      default:
        return null;
    }
    if (!parent || !original) return gone();
    if (!(await available()) || !live()) return;
    return {
      ...exact,
      owner,
      revision: fingerprint({ original, parent }),
      live,
      content,
      parent,
    };
  }
  const patterns = new Map<PatternPreview, string>();
  await database.transaction(async tx => {
    for (const { id, savedAt } of await listSavedPatternAttachments(
      tx,
      () => current() && catalog.current(),
    ))
      patterns.set(Object.freeze({ kind: 'health_pattern', savedAt }), id);
  });
  if (!(await available()) || !catalog.current()) return;
  let attempt = 0;
  return {
    rows: [...choices.keys(), ...patterns.keys()].sort((a, b) =>
      b.savedAt.localeCompare(a.savedAt),
    ),
    remove() {
      attempt++;
    },
    async pick(row: Preview) {
      if (row.kind === 'health_pattern') {
        const id = patterns.get(row);
        if (!id || !catalog.current()) return;
        const ticket = ++attempt;
        return pickSavedPatternAttachment({
          database,
          id,
          preview: row,
          available,
          current: () => ticket === attempt && current(),
        }).catch(() => undefined);
      }
      const stamp = choices.get(row);
      if (!stamp || !catalog.current()) return;
      const ticket = ++attempt;
      const selected = (await resolve(stamp).catch(() => null)) ?? null;
      if (!selected?.live() || ticket !== attempt || !catalog.current()) return;
      const check = selectedReferenceRecheck(selected);
      async function fresh(project = false) {
        if (ticket !== attempt || !check(selected)) return;
        const next = await resolve(stamp!, project).catch(() => undefined);
        if (next === undefined || ticket !== attempt) return;
        if (next && !next.live()) return;
        if (check(next) && next) return next;
      }
      return {
        preview: row,
        identity: () => ({ ...selected.parent }),
        /** True once a check found the original changed or gone. */
        retired: () => !check(selected),
        async recheck() {
          return Boolean(await fresh());
        },
        async holdRevision() {
          const next = await fresh();
          if (next)
            return {
              current: () => ticket === attempt && next.live(),
              dispose: () => {},
            };
        },
        async read() {
          const next = await fresh(true);
          if (next?.content && next.live())
            return {
              ...next.parent,
              content: next.content,
            };
        },
      };
    },
  };
}
