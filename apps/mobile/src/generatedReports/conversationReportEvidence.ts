import {
  readConversationMaterialLease,
  isConversationMaterialKind,
} from './conversationMaterialKind';
import { readSavedPatternDetail } from './readSavedPatternDetail';
import { t } from '../i18n';
import type { SqlDatabase } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { isConversationPhotoSource } from '../conversationTools/conversationArtifactSources';
import {
  possibilityReportTemplate,
  parsePossibilityConversationReport,
} from '../ragConversation/conversationReportTemplate';
import { savedPossibilityNarrativeParts } from '../ragConversation/savedPossibilityNarrativeParts';
import { projectSavedArchivedCitations } from '../ragConversation/savedArchivedCitations';
import {
  parseSavedMedicalDocumentContext,
  savedMedicalDocumentLabel,
  savedMedicalDocumentNoticeFields,
} from './medicalDocumentReportDisplay';
import type { ConversationArtifact } from '../storage/conversationArtifactTypes';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import type { GeneratedReportDetail, GeneratedReportRow } from './types';
import type { ArchivedCitationTarget } from '../ragConversation/useArchivedCitationOpen';

type ConversationGeneratedReportDetail = Omit<
  GeneratedReportDetail,
  'conversationSources'
> & {
  readonly conversationSources?: NonNullable<
    GeneratedReportDetail['conversationSources']
  > & {
    readonly target: ArchivedCitationTarget;
  };
};
import {
  holdSelectedPossibilityAdmission,
  type SelectedPossibilityAdmission,
} from './selectedPossibilityAdmission';
import { savedConversationPossibilityPhotos } from './savedConversationPossibilityPhotos';
import { retainedDisplayOwner } from './retainedConversationReportOwner';
import { savedReportPublicCitationUrl } from './savedReportPublicCitation';
import { readSavedLegacyPossibility } from '../storage/readSavedLegacyPossibility';
import { hasPossibilitySourceReceipt } from '../conversationTools/possibilityConsultedSources';

/** Bind the already selected answer to its exact durable lease. No source
 * lookup starts by projecting compact pill metadata. */
export async function readConversationReportEvidence(
  database: SqlDatabase,
  row: GeneratedReportRow,
  signal: AbortSignal,
  admission?: SelectedPossibilityAdmission,
  selected?: () => boolean,
): Promise<ConversationGeneratedReportDetail | null> {
  const current = () =>
    !signal.aborted &&
    selected?.() !== false &&
    (!admission || admission.isCurrentDatabase(database));
  if (
    row.origin !== 'conversation' ||
    !isConversationMaterialKind(row.kind) ||
    row.key !== `conversation:${row.id}` ||
    row.unavailable ||
    !current()
  )
    return null;
  const storage = createConversationArtifactStorage(
    database,
    admission?.isCurrentDatabase,
  );
  await storage.currentGeneration();
  if (!current()) return null;
  const lease = await readConversationMaterialLease(database, row);
  if (!lease || !current()) return null;
  const { sessionId, sessionVersion, typed } = lease;
  if (row.kind === 'health_pattern')
    return readSavedPatternDetail(
      storage,
      row,
      sessionId,
      sessionVersion,
      current,
    );
  const proof = typed
    ? (retainedDisplayOwner(database, signal, admission) ??
      holdSelectedPossibilityAdmission(database, signal, admission))
    : undefined;
  let keep = false;
  try {
    if (typed && (!proof || !(await proof.confirm()) || !proof.current()))
      return null;
    const exact =
      proof &&
      (await storage.readSavedPossibilityDetail({
        artifactId: row.id,
        createdAt: row.createdAt,
        lease: { id: sessionId, version: sessionVersion },
        current: proof.current,
        confirmProtected: proof.confirm,
      }));
    let saved: ConversationArtifact | null;
    try {
      saved = typed
        ? (exact?.savedArtifact ?? null)
        : await readSavedLegacyPossibility(database, storage, lease, row.id);
    } catch (error) {
      if (!current()) return null;
      if ((await storage.activeSessionVersion(sessionId)) !== sessionVersion)
        return null;
      throw error;
    }
    if (
      !saved ||
      signal.aborted ||
      saved.status !== 'complete' ||
      saved.entryIntent !== 'possibilities' ||
      saved.createdAt !== row.createdAt ||
      saved.sessionId !== sessionId ||
      saved.healthSummary ||
      saved.dailyReport ||
      saved.visitQuestions
    )
      return null;
    if (Boolean(saved.possibilityOriginal) !== typed) return null;
    if (
      proof &&
      (!exact ||
        !proof.renderCurrent() ||
        exact.revision !== saved.possibilityOriginal?.revision)
    )
      return null;
    const report = exact
      ? projectTypedPossibilityReport(exact)
      : parsePossibilityConversationReport(saved.answer);
    if (!report)
      return {
        paragraphs: [saved.answer],
        ...(savedPossibilityNarrativeParts(saved.answer)
          ? { savedPossibilityNarrative: true }
          : {}),
      };
    keep = true;
    const detail = projectConversationPossibility(
      saved,
      sessionVersion,
      report,
      proof?.renderCurrent,
    );
    const shown =
      proof && exact
        ? savedConversationPossibilityPhotos(
            detail,
            saved,
            storage,
            proof,
            current,
            sessionVersion,
          )
        : detail;
    return exact?.newDocumentAvailable
      ? {
          ...shown,
          documentNotices: [
            ...(detail.documentNotices ?? []),
            t('medicalDocument.examDate.newReportDocument'),
          ],
        }
      : shown;
  } finally {
    if (!keep) proof?.dispose();
  }
}

/** Reuse the immutable report sections and exact source metadata in both protected displays. */
export function projectTypedPossibilityReport(exact: {
  sections: readonly string[];
  trailing: string;
}) {
  const template = possibilityReportTemplate();
  return {
    title: template.title,
    sections: template.sections.map((title, index) => ({
      title,
      content:
        exact.sections[index]! +
        (index === template.sections.length - 1 ? exact.trailing : ''),
    })),
  };
}

export function projectConversationPossibility(
  saved: ConversationArtifact,
  sessionVersion: number,
  report: NonNullable<GeneratedReportDetail['conversationPossibility']>,
  possibilityOriginalCurrent?: () => boolean,
): ConversationGeneratedReportDetail {
  return {
    paragraphs: [],
    ...(possibilityOriginalCurrent ? { possibilityOriginalCurrent } : {}),
    conversationPossibility: report,
    savedReportCreatedAt: saved.createdAt,
    ...projectSavedPossibilitySources(saved, sessionVersion),
  };
}

export function projectSavedPossibilitySources(
  saved: ConversationArtifact,
  sessionVersion: number,
): Pick<
  ConversationGeneratedReportDetail,
  'documentNotices' | 'documentPartialPageNotices' | 'conversationSources'
> {
  const documents = parseSavedMedicalDocumentContext(saved.medicalDocuments);
  const matches = new Map<string, number>();
  for (const source of saved.sources) {
    if (isConversationPhotoSource(source)) continue;
    const key = stableJson(source.reference);
    matches.set(key, (matches.get(key) ?? 0) + 1);
  }
  const references = saved.citations ?? [];
  const citations = projectSavedArchivedCitations(
    references,
    savedMedicalDocumentLabel(documents),
  ).filter(item => {
    const ref = references[item.ordinal];
    return (
      ref &&
      matches.get(stableJson(ref)) === 1 &&
      (item.kind === 'personal_record' ||
        savedReportPublicCitationUrl(item, ref) !== undefined)
    );
  });
  return {
    ...savedMedicalDocumentNoticeFields(documents),
    ...(citations.length
      ? {
          conversationSources: {
            target: {
              sessionId: saved.sessionId,
              sessionVersion,
              turnId: saved.id,
              createdAt: saved.createdAt,
            },
            citations,
            consulted: hasPossibilitySourceReceipt(saved, sessionVersion),
          },
        }
      : {}),
  };
}
