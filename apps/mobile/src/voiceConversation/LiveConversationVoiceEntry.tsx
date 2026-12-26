import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useLiveActionConfirmation } from './LiveActionConfirmation';
import { bindLiveCommonConversationStartup } from './liveCommonConversationStartup';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { LiveVoiceTransport } from '../providers/selection/liveVoiceTransport';
import { voiceSettingsStore } from '../voiceSettings/voiceSettingsStore';
import { useInferenceConsent } from '../agent/execution/useInferenceConsent';
import type { ConversationVoiceProps } from './conversationVoiceDependencies';
import { createRealtimeSettingsPermission } from './createRealtimeSettingsPermission';
import { withTranscript } from './displayedTranscripts';
import type { RealtimeTranscript } from './nativeRealtimeVoiceTypes';
import { createRealtimeVoiceSession } from './realtimeVoiceSession';
import { RealtimeVoiceSurface } from './RealtimeVoiceSurface';
import { initialVoiceState } from './voiceTurn';
import { resumeVoice } from './voiceSession';
import { voiceStatus } from './voiceStatus';
import { ownsLiveAudio } from './liveVoiceOwnership';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';

/** Owned Live audio under its exact saved audio permission; never uses legacy Realtime. */
export function LiveConversationVoiceEntry(
  props: ConversationVoiceProps & {
    readonly transport: LiveVoiceTransport;
    readonly onStatusChange?: (value: string) => void;
  },
) {
  const { transport, onStatusChange } = props;
  const { confirm, decision, notice, reportUnsaved, closeNotice } =
    useLiveActionConfirmation();
  const commonRun = useRef<ReturnType<
    typeof bindLiveCommonConversationStartup
  > | null>(null);
  const { consent } = useInferenceConsent();
  const permission = useMemo(
    () => createRealtimeSettingsPermission(consent, true),
    [consent],
  );
  const owner = useRef<ReturnType<typeof createRealtimeVoiceSession> | null>(
    null,
  );
  const starting = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  const [state, setState] = useState(initialVoiceState);
  const [visible, setVisible] = useState(false);
  const [available, setAvailable] = useState(false);
  const [transcripts, setTranscripts] = useState<RealtimeTranscript[]>([]);
  const current = () => ownsLiveAudio(latest.current, owner.current);
  useEffect(() => {
    setTranscripts([]);
    setVisible(false);
    setState(initialVoiceState);
    let catalogCurrent: (() => boolean) | undefined;
    const ownsCall = () =>
      current() && permission.current() && catalogCurrent?.() !== false;
    const common = bindLiveCommonConversationStartup({
      confirm,
      reportUnsaved,
      injected: props.liveCommonTools,
      conversation: { store: props.store, sessionId: props.sessionId },
      readState: () => owner.current?.getState(),
      ownsSystemCall: id => {
        const session = owner.current;
        return (
          session?.getState().identity?.turnId === id &&
          session.isSystemCallActive()
        );
      },
      current: ownsCall,
      credentials: transport.credentials,
    });
    const native = transport.create(
      id => props.store.captureVoiceEnd?.(props.sessionId, id),
      common.registration,
    );
    if (!native) {
      setAvailable(false);
      return;
    }
    let mounted = true;
    setAvailable(true);
    const session = createRealtimeVoiceSession({
      native,
      model: transport.model,
      liveAudioOnly: true,
      sessionId: props.sessionId,
      credentials: async id => {
        const result = await common.credentials(id);
        if (owner.current?.getState().identity?.turnId === id)
          catalogCurrent = result.catalogCurrent;
        return result;
      },
      isCurrent: ownsCall,
      consentMissing: permission.denied,
      changed: (value, paused) => {
        if (value.phase === 'authorizing') catalogCurrent = undefined;
        // A pause cancels the current challenge while keeping the native
        // registration that was acknowledged when this call opened.
        if (paused) common.mute();
        else if (
          ['stopped', 'ended', 'cleaning', 'error'].includes(value.phase)
        ) {
          catalogCurrent = undefined;
          common.retire();
        }
        if (mounted)
          setState(
            value.phase === 'stopped' && !paused
              ? { ...value, phase: 'ended' }
              : value,
          );
      },
      transcript: event => {
        // Late words are no new speech: they must not end a request that is under way.
        if (!event.whileAway) common.observeTranscript(event);
        if (mounted) setTranscripts(prior => withTranscript(prior, event));
      },
    });
    owner.current = session;
    commonRun.current = common;
    const revoke = () => {
      permission.stop();
      common.retire();
      session.stop();
      setVisible(false);
      setTranscripts([]);
    };
    const settings = voiceSettingsStore.subscribe(revoke);
    const clear = subscribeLocalDataClear(revoke);
    const app = subscribeToAppStateChanges(phase => {
      if (
        !session.isSystemCallActive() &&
        (phase === 'background' ||
          (phase === 'inactive' && session.getState().phase !== 'authorizing'))
      ) {
        // Stop capture and tool dispatch. Keep the transcript and its
        // revocation listener until dismissal or an actual owner change.
        permission.park();
        common.retire();
        session.fail();
      }
    });
    return () => {
      mounted = false;
      permission.stop();
      common.retire();
      commonRun.current = null;
      owner.current = null;
      session.dispose();
      settings();
      clear();
      app.remove();
    };
    // Current route and session guards are read on each callback from the live ref.
  }, [
    props.sessionId,
    props.selectionRevision,
    props.store,
    props.liveCommonTools,
    transport,
    permission,
    confirm,
    reportUnsaved,
  ]);
  useEffect(() => {
    owner.current?.revalidate();
  });

  const start = async () => {
    const session = owner.current;
    if (
      !session ||
      starting.current ||
      !current() ||
      AppState.currentState !== 'active'
    )
      return;
    starting.current = true;
    try {
      if (
        !(await permission.authorize(transport.model, () => {
          session.stop();
          if (owner.current === session) {
            setVisible(false);
            setTranscripts([]);
          }
        }))
      ) {
        // Leaving the app during the check cancels the start without an answer.
        if (owner.current === session && permission.denied())
          setState({ ...initialVoiceState, phase: 'error', error: 'consent' });
        return;
      }
      if (
        owner.current !== session ||
        !current() ||
        AppState.currentState !== 'active'
      ) {
        permission.stop();
        return;
      }
      setTranscripts([]);
      closeNotice();
      setVisible(true);
      session.start();
    } finally {
      starting.current = false;
    }
  };
  const stop = (graceful: boolean) => {
    commonRun.current?.retire();
    if (graceful) owner.current?.stop(true);
    permission.stop();
    if (!graceful) owner.current?.stop();
    setVisible(false);
    setTranscripts([]);
  };
  // A staged photo explains the composer, not a call that is on screen.
  // Live turn detection advances after a pause; the modal has no finish control.
  const photo = !visible && props.photoPending;
  const status = voiceStatus(photo, false, false, state, {
    manualFinish: false,
  });
  useEffect(() => {
    onStatusChange?.(status);
    return () => onStatusChange?.('');
  }, [status, onStatusChange]);
  return (
    <RealtimeVoiceSurface
      decision={decision ?? notice}
      visible={visible}
      state={state}
      status={status}
      model={transport.model}
      transcripts={transcripts.filter(
        item =>
          state.identity?.sessionId === props.sessionId &&
          item.callId === state.identity.turnId,
      )}
      disabled={!available || props.busy || props.photoPending}
      statusExternallyRendered={Boolean(props.onStatusChange)}
      start={start}
      stop={() => stop(true)}
      mute={() => owner.current?.mute()}
      resume={() => resumeVoice(owner.current)}
      onDismiss={() => stop(false)}
    />
  );
}
