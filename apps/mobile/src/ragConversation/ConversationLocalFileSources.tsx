import {
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { DailyReportSourceSheetScope } from '../aiFeatures/integration/DailyReportSourceSheetScope';
import { EvidenceRouteScrollView } from '../aiFeatures/integration/EvidenceRouteScrollView';
import { EvidenceSourceSections } from '../aiFeatures/integration/EvidenceSourceSections';
import { PersonalSourceSheet } from '../aiFeatures/integration/PersonalSourceSheet';
import { PersonalSourceSheetStatus } from '../aiFeatures/integration/PersonalSourceSheetStatus';
import { t } from '../i18n';
import { attachedFileLabel } from './conversationAttachedFile';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import {
  ConversationCitationStrip,
  ConversationSourcePill,
} from './ConversationSourcePill';
import { conversationExecutionNative } from './conversationExecutionNative';
import { localFileCitationFor } from './ephemeralLocalFileCitations';

type Citation = NonNullable<ReturnType<typeof localFileCitationFor>>;
type Sections = NonNullable<Awaited<ReturnType<Citation['open']>>>;
type Slot = {
  controller: AbortController;
  cleanup: (() => void)[];
  shown: boolean;
};
type Panel = { slot: Slot; sections?: Sections; unavailable?: true };

/** Shared source pill/sheet, backed by the live attachment, or by nothing but
 * its name once the turn is reloaded. */
export function ConversationLocalFileSources({ source }: { source: Citation }) {
  const scope = useContext(DailyReportSourceSheetScope);
  const owner = scope?.owner;
  const route = owner?.route;
  const active = useRef<Slot | undefined>(undefined);
  const [panel, setPanel] = useState<Panel>();
  const label = attachedFileLabel(source);

  const retire = useCallback((slot = active.current) => {
    if (!slot || active.current !== slot) return;
    active.current = undefined;
    slot.controller.abort();
    slot.cleanup.splice(0).forEach(cleanup => cleanup());
    setPanel(current => (current?.slot === slot ? undefined : current));
  }, []);
  useLayoutEffect(() => () => retire(), [source, scope, retire]);
  const ownsRoute = () =>
    route?.isCurrent() === true && owner?.routeOwnsDraft?.() !== false;

  const open = () => {
    if (
      !scope ||
      !ownsRoute() ||
      owner?.() !== true ||
      AppState.currentState !== 'active' ||
      !source.current() ||
      active.current
    )
      return;
    const slot: Slot = {
      controller: new AbortController(),
      cleanup: [],
      shown: false,
    };
    active.current = slot;
    const lost = () => retire(slot);
    const current = () =>
      active.current === slot && ownsRoute() && source.current();
    const track = (cleanup?: () => void) => {
      if (!cleanup) return;
      if (active.current === slot) slot.cleanup.push(cleanup);
      else cleanup();
    };
    track(scope.claim(lost));
    track(
      route?.subscribe(() => {
        if (!ownsRoute()) lost();
      }),
    );
    track(
      owner?.subscribeRoot?.(visible => {
        if (!visible) lost();
      }),
    );
    track(
      source.subscribe(() => {
        if (!source.current()) lost();
      }),
    );
    track(subscribeLocalDataClear(lost));
    // Do not clear settled display on app transitions; real protection loss
    // cancels only an unfinished read and cannot reopen it after unlock.
    track(
      conversationExecutionNative()?.subscribe(event => {
        if (event.kind === 'protectedData' && !event.available && !slot.shown) {
          slot.controller.abort();
          if (current()) setPanel({ slot, unavailable: true });
        }
      }),
    );
    if (!current()) return lost();
    setPanel({ slot });
    const unavailable = () => {
      if (current()) setPanel({ slot, unavailable: true });
    };
    source
      .open(
        slot.controller.signal,
        () => current() && AppState.currentState === 'active',
      )
      .then(sections => {
        if (!current()) return;
        if (
          !sections ||
          slot.controller.signal.aborted ||
          AppState.currentState !== 'active'
        )
          return unavailable();
        slot.shown = true;
        setPanel({ slot, sections });
      }, unavailable);
  };

  const openedSections = panel?.sections;
  return (
    <>
      <ConversationCitationStrip>
        <ConversationSourcePill
          testID="conversation-local-file-source"
          icon="doc.text"
          label={label}
          caption={label}
          disabled={!route || !source.current()}
          onPress={open}
        />
      </ConversationCitationStrip>
      {panel && ownsRoute() && source.current() ? (
        <PersonalSourceSheet close={() => retire(panel.slot)} title={label}>
          {openedSections ? (
            <EvidenceRouteScrollView
              localSheet
              testID="conversation-local-file-source-detail"
            >
              {edgeLane => (
                <EvidenceSourceSections
                  compactSheet
                  edgeLane={edgeLane}
                  sections={[
                    {
                      title: label,
                      hero: {
                        body:
                          openedSections
                            .map(section =>
                              section.pageNumber === undefined
                                ? section.text
                                : t('medicalDocument.citation.page', {
                                    page: section.pageNumber,
                                  }) +
                                  '\n' +
                                  section.text,
                            )
                            .join('\n\n') ||
                          t('ragConversation.file.sourceTextUnavailable'),
                        consumedLabels: [],
                      },
                      rows: [],
                    },
                  ]}
                />
              )}
            </EvidenceRouteScrollView>
          ) : (
            <PersonalSourceSheetStatus
              ownsModalStatus
              unavailable={panel.unavailable === true}
            />
          )}
        </PersonalSourceSheet>
      ) : null}
    </>
  );
}
