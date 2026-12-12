import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { protectedDatabaseOwnerIdentity } from '../storage/protectedReadEpoch';
import { captureIndependentReadRevision } from '../storage/protectedReadRevision';
import {
  readSavedBookmarkStamps,
  type SavedBookmarkStamp,
} from '../storage/savedBookmarkIncarnations';
import { currentRecordingProtection } from './conversationRecordingPickerPage';
import { selectedReferenceRecheck } from './selectedReferenceRecheck';

type Preview = Readonly<Pick<SavedBookmarkStamp, 'kind' | 'savedAt'>>;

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
    if (stamp)
      choices.set(Object.freeze({ kind, savedAt: stamp.savedAt }), stamp);
  }

  // Resolve only the explicitly tapped original. Keep the fingerprint in
  // this closure, never the body, and expose no transport authorization.
  async function resolve(stamp: SavedBookmarkStamp) {
    if (!(await available())) return null;
    const read = captureIndependentReadRevision(database);
    if (!read) return null;
    const live = () => current() && read.current();
    const { kind, id } = stamp;
    const exact = (await readSavedBookmarkStamps(database)).find(
      item =>
        item.kind === kind &&
        item.id === id &&
        item.incarnation === stamp.incarnation &&
        item.savedAt === stamp.savedAt,
    );
    if (!exact || !live()) return null;
    let original: unknown;
    switch (kind) {
      case 'daily':
        original = await storage.readSavedGeneratedReportReference(id, live);
        break;
      case 'health_summary':
        original = await storage.readSavedHealthSummaryReference(id, live);
        break;
      case 'visit_questions':
        original = await storage.readSavedVisitQuestionReference(id, live);
        break;
      case 'disease_possibilities':
        original = await storage.readSavedDiseasePossibilitiesReference(
          id,
          live,
        );
        break;
      default:
        return null;
    }
    if (!original || !(await available()) || !live()) return null;
    return { ...exact, owner, revision: fingerprint(original), live };
  }
  let attempt = 0;
  return {
    rows: [...choices.keys()],
    remove() {
      attempt++;
    },
    async pick(row: Preview) {
      const stamp = choices.get(row);
      if (!stamp || !catalog.current()) return;
      const ticket = ++attempt;
      const selected = await resolve(stamp).catch(() => null);
      if (!selected?.live() || ticket !== attempt || !catalog.current()) return;
      const check = selectedReferenceRecheck(selected);
      return {
        preview: row,
        async recheck() {
          if (ticket !== attempt) return false;
          if (!check(selected)) return false;
          const next = await resolve(stamp).catch(() => null);
          return check(ticket === attempt && next?.live() ? next : null);
        },
      };
    },
  };
}
