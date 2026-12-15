import { createContext, useLayoutEffect, useRef, useState } from 'react';
import type { DailyReportIdentity, DailyReportOutput } from '@orot/domain';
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
import { dailyReportSupplementSources } from './dailyReportSupplement';
import type { DailyReportCitationPresentation } from './dailyReportCitationPresentation';

export const DailyReportSourceResolverContext =
  createContext<AiFeatureServices['dailyReportSources']>(undefined);

/** Match the same cited claims that the existing resolver uses; no extra read.
 * Conversation photo, meal and notice lines have no history row to open, so
 * they never draw the source button on their own (follow-up #3946). */
export function hasDailyReportCitations(
  report: Pick<DailyReportOutput, 'observations' | 'supportedContext'>,
): boolean {
  return [report.observations, report.supportedContext].some(claims =>
    claims.some(
      claim =>
        Array.isArray(claim?.sourceReferences) &&
        claim.sourceReferences.some(
          ref => !dailyReportSupplementSources.has(ref?.source),
        ),
    ),
  );
}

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
  sourceAvailable?: boolean;
}) {
  const [sources, setSources] = useState<DailyReportCitationPresentation>();
  const [expanded, setExpanded] = useState<number>();
  const [otherExpanded, setOtherExpanded] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const presentationOwner = useRef<(() => boolean) | undefined>(undefined);
  // Resolving a source requires permission; expanding already loaded groups does not.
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
  }, [identity.key, runId, revision, resolve]);
  const load = async (selected?: number) => {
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
        selected === undefined ? 'presentation' : 'saved-source',
      );
      // A late deletion may retire only the report that requested it.
      if (ownsReply()) {
        const current =
          result.status === 'current' && selected !== undefined
            ? result.sources[selected]
            : undefined;
        if (result.status === 'deleted') {
          setSources(undefined);
          // A deleted report is withdrawn by its route.
          onStale();
        } else if (
          result.status !== 'current' ||
          (selected !== undefined && !current)
        ) {
          setSources(undefined);
          setError(true);
        } else if (current) onOpen(current);
        else {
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
        setError(true);
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  };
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
  const open = () => {
    load().catch(() => undefined);
  };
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
  const InitialStrip =
    transcript && !overview
      ? ConversationCitationStrip
      : ConversationCitationWrap;
  // The launcher is only an entry to the existing lazy capability. Once
  // authorized labels are present, their pills replace it without another read.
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
            onPress={open}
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
