import type { GeneratedReportDetailPresentationState } from './GeneratedReportDetailPresentation';
import type { SavedArchivedCitation } from '../ragConversation/savedArchivedCitations';
import type { GeneratedReportCitationSelection } from './types';
import { openSavedReportCitation } from './useSavedReportPublicCitation';

/** A read receipt only identifies the saved report; the displayed route owns
 * source gestures and an obsolete action generation cannot navigate. */
export function guardDailyReportPresentation(
  state: GeneratedReportDetailPresentationState,
  owner: (() => boolean) | undefined,
  current: () => boolean,
  retire: () => void,
  open: ((selection: GeneratedReportCitationSelection) => void) | undefined,
): GeneratedReportDetailPresentationState {
  if (owner?.() === false) return { status: 'unavailable' };
  if (state.status !== 'ready' || !state.detail.savedDailySource) return state;
  const source = state.detail.savedDailySource;
  const actionCurrent = () => owner?.() === true && current();
  return {
    ...state,
    detail: {
      ...state.detail,
      savedDailySource: {
        ...source,
        actionCurrent,
        open:
          open &&
          (selection => {
            if (actionCurrent()) open(selection);
          }),
        presentationCurrent: () => owner?.() === true,
        retire: () => {
          if (actionCurrent()) retire();
        },
      },
    },
  };
}

type CitationActionInput = Omit<
  Parameters<typeof openSavedReportCitation>[0],
  'detail' | 'selection' | 'citation' | 'owner' | 'openReportSource'
> & {
  readonly state: GeneratedReportDetailPresentationState;
  readonly owner: AbortController | null;
  readonly dailyCurrent: () => boolean;
  readonly retire: () => void;
  readonly openReportSource?: Parameters<
    typeof openSavedReportCitation
  >[0]['openReportSource'];
};

/** Route presentation captures only the selected report and its current action. */
export function createSavedReportCitationPresentation({
  state,
  owner,
  openReportSource,
  dailyCurrent,
  retire,
  ...input
}: CitationActionInput) {
  const onOpenCitation =
    openReportSource &&
    ((
      selection: GeneratedReportCitationSelection,
      citation?: SavedArchivedCitation,
    ) => {
      if (!owner || state.status !== 'ready') return;
      openSavedReportCitation({
        ...input,
        detail: state.detail,
        selection,
        citation,
        owner,
        openReportSource,
      });
    });
  return {
    state: guardDailyReportPresentation(
      state,
      input.reportOwner,
      dailyCurrent,
      retire,
      onOpenCitation,
    ),
    onOpenCitation,
  };
}

/** A retained old body never takes the request owner of an in-flight reread. */
export function isPublishedDailySource(
  state: GeneratedReportDetailPresentationState,
  owner: (() => boolean) | undefined,
  generation: number,
) {
  return (
    state.status === 'ready' &&
    owner?.() === true &&
    state.generation === generation
  );
}
