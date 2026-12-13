import type { RecordDecline, RegisteredRead } from './liveRecordConsent';

const firstDecline =
  '지금은 그 기록을 찾아볼 수 없어요. 설정의 음성 모델에서 보내는 정보를 확인하면 쓸 수 있어요. 대신 아는 범위에서 답할게요.';
const repeatDecline = '그 기록은 지금 찾아볼 수 없어요.';

/** One instance belongs to one audio call. The owner must supply a confirmed
 * record request and a current local speech sink. Never use caption fragments,
 * generated arguments, or the absence of a tool to infer a request. */
export function createLiveRecordDecline(call: {
  readonly callId: string;
  readonly current: () => boolean;
  readonly protectedDataAvailable: () => Promise<boolean>;
  readonly speakLocally: (sentence: string) => boolean;
}) {
  const attempted = new Set<string>();
  let announced = false;
  return async (read: RegisteredRead, decision?: RecordDecline) => {
    if (
      decision?.read !== read ||
      (decision.status !== 'missing' &&
        decision.status !== 'revoked' &&
        decision.status !== 'insufficient')
    )
      return;
    const { request } = read;
    if (request?.kind !== 'app-finalized') return;
    const { callId, socketEpoch, sessionId, inputId } = request.owner;
    if (!socketEpoch.trim() || !inputId.trim()) return;
    // A retry may use a new response, delegation or tool for the same input.
    const key = JSON.stringify([sessionId, socketEpoch, inputId]);
    const current = () =>
      callId === call.callId &&
      !read.signal.aborted &&
      call.current() &&
      request.current() &&
      read.current(read) &&
      decision.current() &&
      !attempted.has(key);
    try {
      if (!current() || !(await call.protectedDataAvailable()) || !current())
        return;
      // A rejected or uncertain handoff still consumes this input. Only an
      // accepted handoff changes the wording for the next distinct request.
      attempted.add(key);
      if (call.speakLocally(announced ? repeatDecline : firstDecline))
        announced = true;
    } catch {
      // An uncertain speech handoff must not be retried or reach the provider.
    }
  };
}
