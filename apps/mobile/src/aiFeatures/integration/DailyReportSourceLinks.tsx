import {
  createContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { DailyReportIdentity } from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import { DailyReportCitationControl } from './DailyReportCitationControl';
import { AppText } from '../../layout/AppText';
import {
  ConversationCitationList,
  ConversationCitationStrip,
  ConversationCitationWrap,
} from '../../ragConversation/ConversationSourcePill';
import { t } from '../../i18n';
import type { AiFeatureServices } from './featureServices';
import { DailyReportSourceGroups } from './DailyReportSourceGroups';
import type { DailyReportCitationPresentation } from './dailyReportCitationPresentation';

export const DailyReportSourceResolverContext =
  createContext<AiFeatureServices['dailyReportSources']>(undefined);

import type { DailyReportSourceAvailability } from './dailyReportSourceAvailability';
export {
  dailyReportSourceAvailability,
  hasDailyReportCitations,
} from './dailyReportSourceAvailability';

/** Resolve every link through the active report revision before opening a source. */
export function DailyReportSourceLinks({
  identity,
  runId,
  revision,
  resolve,
  allowAction,
  confirmAction,
  allowPresentation = allowAction,
  controlsDisabled = false,
  onOpen,
  onStale,
  testIDPrefix,
  transcript = false,
  overview = false,
  sourceAvailable,
}: {
  identity: DailyReportIdentity;
  runId: string;
  revision: number;
  resolve?: AiFeatureServices['dailyReportSources'];
  allowAction?: () => boolean;
  confirmAction?: () => Promise<boolean>;
  allowPresentation?: () => boolean;
  controlsDisabled?: boolean;
  onOpen: (source: EvidenceReference) => void;
  onStale: () => void;
  testIDPrefix?: string;
  transcript?: boolean;
  overview?: boolean;
  sourceAvailable?: DailyReportSourceAvailability;
}) {
  const [sources, setSources] = useState<DailyReportCitationPresentation>();
  const [expanded, setExpanded] = useState<number>();
  const [otherExpanded, setOtherExpanded] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const presentationOwner = useRef<(() => boolean) | undefined>(undefined);
  const disabled =
    controlsDisabled || !resolve || allowPresentation?.() === false;
  useLayoutEffect(() => {
    presentationOwner.current = undefined;
    setSources(undefined);
    setError(false);
    setExpanded(undefined);
    setOtherExpanded(false);
    setBusy(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [identity.key, runId, revision, resolve, sourceAvailable]);
  const load = async (selected?: number, probe = false) => {
    if (
      controlsDisabled ||
      !resolve ||
      request.current ||
      sourceAvailable === false ||
      presentationOwner.current?.() === false ||
      allowPresentation?.() === false ||
      allowAction?.() === false
    )
      return;
    const mode = selected === undefined ? 'presentation' : 'saved-source';
    const controller = new AbortController();
    const ownsReply = () =>
      !controller.signal.aborted &&
      request.current === controller &&
      presentationOwner.current?.() !== false &&
      allowPresentation?.() !== false &&
      allowAction?.() !== false;
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      // A refused gesture must not collapse previously resolved groups.
      if (confirmAction && (!(await confirmAction()) || !ownsReply())) {
        if (ownsReply()) setError(true);
        return;
      }
      const result = await resolve(
        identity,
        runId,
        revision,
        controller.signal,
        probe ? 'probe' : mode,
      );
      // A late deletion may retire only the report that requested it.
      if (ownsReply()) {
        const current =
          result.status === 'current' && selected !== undefined
            ? result.sources[selected]
            : undefined;
        if (result.status === 'deleted') {
          setSources(undefined);
          if (!probe) onStale();
        } else if (
          result.status !== 'current' ||
          (selected !== undefined && !current)
        ) {
          setSources(undefined);
          if (!probe) setError(true);
        } else if (current) onOpen(current);
        else {
          if (probe && !result.presentation) return;
          presentationOwner.current =
            'presentationOwnerCurrent' in result
              ? result.presentationOwnerCurrent
              : undefined;
          if (presentationOwner.current?.() === false) return;
          setExpanded(undefined);
          setOtherExpanded(false);
          setSources(
            result.presentation ?? {
              statistics: [],
              directSources: result.sources.map((_source, index) => index),
              otherSources: [],
            },
          );
        }
      }
    } catch {
      if (ownsReply()) {
        setSources(undefined);
        if (!probe) setError(true);
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  const shouldProbe =
    sourceAvailable === 'verify-supplemental' &&
    !disabled &&
    allowAction?.() !== false;
  const probeSupplemental = useEffectEvent(() => {
    if (!sources) load(undefined, true).catch(() => undefined);
  });
  useEffect(() => {
    if (shouldProbe) probeSupplemental();
  }, [identity.key, runId, revision, resolve, shouldProbe]);
  const groups = (visibleCount: number) => (
    <DailyReportSourceGroups
      {...{
        sources,
        expanded,
        setExpanded,
        otherExpanded,
        setOtherExpanded,
        busy,
        controlsDisabled,
        sourceActionsDisabled: disabled,
        transcript: true,
        visibleCount,
        testIDPrefix,
      }}
      onSelect={index => {
        load(index).catch(() => undefined);
      }}
    />
  );
  const stripID = testIDPrefix ? `${testIDPrefix}-citation-strip` : undefined;
  const controlID = testIDPrefix ? `${testIDPrefix}-sources` : undefined;
  if (
    !resolve ||
    sourceAvailable === false ||
    allowPresentation?.() === false ||
    presentationOwner.current?.() === false
  )
    return null;

  const count = sources
    ? sources.statistics.length +
      sources.directSources.length +
      (sources.otherSources.length ? 1 : 0)
    : 0;
  if (sourceAvailable === 'verify-supplemental' && !count) return null;
  const InitialStrip =
    transcript && !overview
      ? ConversationCitationStrip
      : ConversationCitationWrap;
  // The lazy launcher yields to authorized pills without another read.
  return (
    <>
      {sources ? (
        <ConversationCitationList
          key={JSON.stringify([identity.key, runId, revision])}
          count={count}
          testID={stripID}
          controlsDisabled={disabled || busy}
          wrap={overview || sources.documentLabels !== undefined || !transcript}
        >
          {groups}
        </ConversationCitationList>
      ) : (
        <InitialStrip testID={overview ? undefined : stripID}>
          <DailyReportCitationControl
            testID={controlID}
            title={t('dailyReport.sources')}
            transcript
            busy={busy}
            disabled={disabled}
            onPress={() => {
              load().catch(() => undefined);
            }}
          />
        </InitialStrip>
      )}
      {error ? (
        <AppText accessibilityRole="alert">
          {t('aiFeatures.source.unavailable')}
        </AppText>
      ) : null}
    </>
  );
}
