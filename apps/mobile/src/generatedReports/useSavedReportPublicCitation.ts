import { bindCatalogRowOwner } from './catalogRowOwner';
import { useRef, useState, type RefObject } from 'react';
import { Linking } from 'react-native';
import type { SavedArchivedCitation } from '../ragConversation/savedArchivedCitations';
import { openGeneratedReportReader } from './readers';
import { savedReportPublicCitationUrl } from './savedReportPublicCitation';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportDetail,
  GeneratedReportRow,
} from './types';
export type SavedReportSourceTrip = {
  phase: 'leaving' | 'covered';
  readonly target: GeneratedReportCitationSelection['target'];
};

/** Press-only lookup owned by the exact currently displayed Records read. */
export function useSavedReportPublicCitation() {
  const running = useRef<AbortController | null>(null);
  const [failedOwner, setFailedOwner] = useState<AbortSignal>();

  async function open(
    selection: GeneratedReportCitationSelection,
    citation: Pick<SavedArchivedCitation, 'kind' | 'publicOrdinal'>,
    ownerSignal: AbortSignal,
    isCurrent: () => boolean,
  ) {
    if (
      ownerSignal.aborted ||
      !isCurrent() ||
      'standaloneSummaryRevision' in selection.target ||
      'visitQuestion' in selection.target
    )
      return;
    running.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    running.current = controller;
    const abort = () => controller.abort();
    ownerSignal.addEventListener('abort', abort, { once: true });
    setFailedOwner(undefined);
    const current = () =>
      !signal.aborted && !ownerSignal.aborted && isCurrent();
    // The tap reads the saved citation directly; no app protection witness.
    const confirm = async () => current();
    try {
      if (!(await confirm())) return;
      const archive = (await openGeneratedReportReader()).archivedSources;
      if (!(await confirm())) return;
      const selected = await archive?.resolve(
        selection.target,
        selection.ordinal,
        signal,
      );
      if (!(await confirm())) return;
      const url =
        selected?.kind === 'external'
          ? savedReportPublicCitationUrl(citation, selected.reference)
          : undefined;
      if (!url) {
        setFailedOwner(ownerSignal);
        return;
      }
      await Linking.openURL(url);
    } catch {
      if (current()) setFailedOwner(ownerSignal);
    } finally {
      ownerSignal.removeEventListener('abort', abort);
      if (running.current === controller) running.current = null;
    }
  }

  return { open, failedOwner };
}

/** Dispatch only the pill object belonging to the exact current rendered report. */
export function openSavedReportCitation({
  row,
  detail,
  selection,
  citation,
  owner,
  reportOwner,
  isCurrent,
  sourceTrip,
  scroll,
  openReportSource,
  externalCitation,
}: {
  readonly row: GeneratedReportRow;
  readonly detail: GeneratedReportDetail;
  readonly selection: GeneratedReportCitationSelection;
  readonly citation: SavedArchivedCitation | undefined;
  readonly owner: AbortController;
  readonly reportOwner?: () => boolean;
  readonly isCurrent: () => boolean;
  readonly sourceTrip: RefObject<SavedReportSourceTrip | undefined>;
  readonly scroll:
    | { readonly preserve: () => void; readonly restore: () => void }
    | null
    | undefined;
  readonly openReportSource: (
    selection: GeneratedReportCitationSelection,
  ) => boolean;
  readonly externalCitation: ReturnType<typeof useSavedReportPublicCitation>;
}) {
  if (
    !isCurrent() ||
    selection.target.turnId !== row.id ||
    selection.target.createdAt !== row.createdAt
  )
    return;
  if ('visitQuestion' in selection.target) {
    const target = selection.target;
    if (
      row.origin !== 'visit' ||
      citation ||
      !detail.visitQuestions?.some(question =>
        question.sourceLinks?.includes(target),
      )
    )
      return;
  } else if (
    !citation ||
    !detail.conversationSources?.citations.includes(citation) ||
    detail.conversationSources.target !== selection.target
  )
    return;
  if (
    citation?.kind === 'public_web' ||
    citation?.kind === 'external_medical'
  ) {
    externalCitation.open(selection, citation, owner.signal, isCurrent);
    return;
  }
  if (citation && citation.kind !== 'personal_record') return;
  sourceTrip.current = {
    phase: 'leaving',
    target: selection.target,
  };
  scroll?.preserve();
  // The source screen stays bound to the report's database.
  if (reportOwner) bindCatalogRowOwner(selection, reportOwner);
  if (!openReportSource(selection)) sourceTrip.current = undefined;
}
