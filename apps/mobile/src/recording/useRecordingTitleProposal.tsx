import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, StyleSheet } from 'react-native';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { generateRecordingTitle } from './recordingTitleGeneration';

type Proposal = NonNullable<Awaited<ReturnType<typeof generateRecordingTitle>>>;

export function useRecordingTitleProposal(
  sourceId: string,
  owner: NavigationRouteOwnership | undefined,
  saved?: (title: string) => void,
) {
  const attempt = useRef<{ abort: AbortController } | undefined>(undefined);
  const callback = useRef(saved);
  callback.current = saved;
  const [proposal, setProposal] = useState<Proposal>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [coverage, setCoverage] = useState<number>();
  const [blocked, setBlocked] = useState(false);
  const waiting = useRef(false);
  useEffect(() => {
    waiting.current = false;
    setBlocked(false);
    if (!proposal) return;
    let revision = 0;
    const change = AppState.addEventListener('change', phase => {
      const request = ++revision;
      waiting.current = true;
      setBlocked(true);
      if (phase !== 'active') return;
      proposal
        .recheck(() => revision === request)
        .then(ready => {
          if (!ready || revision !== request || proposal.signal.aborted) return;
          waiting.current = false;
          setBlocked(false);
        })
        .catch(() => undefined);
    });
    return () => {
      ++revision;
      change.remove();
    };
  }, [proposal]);
  useLayoutEffect(() => {
    const retire = () => {
      attempt.current?.abort.abort();
    };
    setProposal(undefined);
    setBusy(false);
    setError(false);
    const unsub = owner?.subscribe(() => {
      if (!owner.isCurrent()) retire();
    });
    return () => {
      const stale = attempt.current;
      attempt.current = undefined;
      unsub?.();
      stale?.abort.abort();
    };
  }, [sourceId, owner]);

  async function start() {
    if (!callback.current || !owner?.isCurrent() || attempt.current) return;
    const run = { abort: new AbortController() };
    attempt.current = run;
    const current = () =>
      attempt.current === run && owner.isCurrent() && !run.abort.signal.aborted;
    const close = () => {
      if (attempt.current !== run) return;
      attempt.current = undefined;
      setProposal(undefined);
      setBusy(false);
    };
    run.abort.signal.addEventListener('abort', close, { once: true });
    setError(false);
    setBusy(true);
    try {
      const proposed = await generateRecordingTitle(
        sourceId,
        run.abort.signal,
        current,
        hasAppointmentPreparationSnapshotSurface,
      );
      if (!proposed || !current() || proposed.signal.aborted) {
        proposed?.discard();
        if (current()) setError(true);
        close();
        return;
      }
      proposed.signal.addEventListener('abort', close, { once: true });
      setProposal(proposed);
      setBusy(false);
    } catch {
      if (current()) setError(true);
      close();
    }
  }

  async function save() {
    const current = attempt.current;
    if (!current || !proposal || busy || waiting.current || !owner?.isCurrent())
      return;
    setBusy(true);
    const title = proposal.title;
    const stored = await proposal.save();
    if (owner.isCurrent() && !current.abort.signal.aborted) {
      if (stored) callback.current?.(title);
      else setError(true);
    }
  }

  return {
    start,
    busy,
    draft: !!proposal,
    view:
      proposal || error ? (
        <AppointmentPreparationSnapshotSurface
          style={styles.draft}
          onLocalized={generation => {
            proposal?.discard();
            setCoverage(generation);
          }}
          presentationGeneration={coverage}
        >
          {error ? (
            <AppText accessibilityRole="alert">
              {t('recording.detail.aiTitleUnavailable')}
            </AppText>
          ) : null}
          {proposal ? (
            <>
              <AppText testID="recording-title-proposal">
                {proposal.title}
              </AppText>
              <AppButton
                title={t('recording.detail.aiTitleSave')}
                disabled={busy || blocked}
                onPress={save}
                testID="recording-title-save"
              />
              <AppButton
                title={t('recording.library.cancel')}
                variant="secondary"
                disabled={busy}
                onPress={() => proposal.discard()}
              />
            </>
          ) : null}
        </AppointmentPreparationSnapshotSurface>
      ) : null,
  };
}

const styles = StyleSheet.create({ draft: { gap: 8 } });
