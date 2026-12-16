import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { generateRecordingTitle } from './recordingTitleGeneration';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { appSpacing } from '../layout/appSpacing';

type Proposal = NonNullable<Awaited<ReturnType<typeof generateRecordingTitle>>>;

export function useRecordingTitleProposal(
  sourceId: string,
  owner: NavigationRouteOwnership | undefined,
  saved?: (title: string) => void,
  consent?: ExecutionConsentPort,
) {
  const attempt = useRef<{ abort: AbortController } | undefined>(undefined);
  const epoch = useRef<symbol | undefined>(undefined);
  const [renderedEpoch, setRenderedEpoch] = useState<symbol>();
  const callback = useRef(saved);
  callback.current = saved;
  const consentRef = useRef(consent);
  consentRef.current = consent;
  const [proposal, setProposal] = useState<Proposal>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useLayoutEffect(() => {
    const retire = () => {
      attempt.current?.abort.abort();
    };
    setProposal(undefined);
    setBusy(false);
    setError(false);
    let locked = false;
    const rotate = () => {
      epoch.current = undefined;
      if (locked || AppState.currentState !== 'active' || !owner?.isCurrent())
        return;
      const next = Symbol();
      epoch.current = next;
      setRenderedEpoch(next);
    };
    rotate();
    const phase = subscribeToAppStateChanges(next => {
      if (next === 'active') {
        if (!epoch.current) rotate();
      } else {
        epoch.current = undefined;
      }
    });
    const unsub = owner?.subscribe(() => {
      if (!owner.isCurrent()) retire();
      rotate();
    });
    const stopProtection = createNativeProtectedDataWitness()?.subscribeToLoss(
      () => {
        locked = true;
        epoch.current = undefined;
      },
      () => {
        locked = false;
        rotate();
      },
    );
    return () => {
      const stale = attempt.current;
      attempt.current = undefined;
      unsub?.();
      stale?.abort.abort();
      epoch.current = undefined;
      phase.remove();
      stopProtection?.();
    };
  }, [sourceId, owner]);

  async function start() {
    if (
      !renderedEpoch ||
      epoch.current !== renderedEpoch ||
      AppState.currentState !== 'active' ||
      !callback.current ||
      !owner?.isCurrent() ||
      attempt.current
    )
      return;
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
    const phase = subscribeToAppStateChanges(next => {
      if (next !== 'active') run.abort.abort();
    });
    const protection = createNativeProtectedDataWitness();
    const stopProtection = protection?.subscribeToLoss(() => run.abort.abort());
    setError(false);
    setBusy(true);
    try {
      if (
        (protection && !(await protection.confirmAvailable())) ||
        !current() ||
        epoch.current !== renderedEpoch ||
        AppState.currentState !== 'active'
      ) {
        close();
        return;
      }
      const proposed = await generateRecordingTitle(
        sourceId,
        run.abort.signal,
        current,
        // A settled proposal stays across lock and app return; only a real
        // data clear, source deletion or owner change withdraws it.
        true,
        consentRef.current,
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
    } finally {
      phase.remove();
      stopProtection?.();
    }
  }

  async function save() {
    const current = attempt.current;
    const owns = () =>
      !!renderedEpoch &&
      epoch.current === renderedEpoch &&
      AppState.currentState === 'active' &&
      owner?.isCurrent() &&
      attempt.current === current;
    if (!current || !proposal || busy || !owner || !owns()) return;
    setBusy(true);
    const witness = createNativeProtectedDataWitness();
    if ((witness && !(await witness.confirmAvailable())) || !owns()) {
      if (attempt.current === current) {
        setBusy(false);
        if (owns()) setError(true);
      }
      return;
    }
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
        <View style={styles.draft}>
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
                disabled={busy}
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
        </View>
      ) : null,
  };
}

const styles = StyleSheet.create({ draft: { gap: appSpacing.sm } });
