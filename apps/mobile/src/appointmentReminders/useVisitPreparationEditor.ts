import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { t } from '../i18n';
import {
  readVisitPreparation,
  saveVisitPreparation,
  type Appointment,
  type VisitPreparation,
} from '@orot/storage';
import type { RestoredSavedVisitQuestions } from '../aiFeatures/integration/savedVisitQuestionTypes';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { useNavigationLeaveStateRegistration } from '../navigation';

type Loaded = Awaited<ReturnType<typeof readVisitPreparation>>;

/** Local preparation edits are scoped to the reviewed revision and never enter generation. */
function mergePreparationQuestions(
  saved: RestoredSavedVisitQuestions,
  previous: VisitPreparation['questions'],
): VisitPreparation['questions'] {
  const live = new Map(
    saved.questions.map(question => [question.identity.id, question]),
  );
  const ordered: VisitPreparation['questions'] = [];
  for (const question of previous) {
    if (live.get(question.id)?.identity.expectedRevision !== question.revision)
      continue;
    ordered.push(question);
    live.delete(question.id);
  }
  for (const question of live.values()) {
    ordered.push({
      id: question.identity.id,
      revision: question.identity.expectedRevision,
      text: question.questionText,
      included: true,
    });
  }
  return ordered;
}

export function useVisitPreparationEditor({
  appointment,
  saved,
}: {
  appointment: Appointment;
  saved: RestoredSavedVisitQuestions;
}) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [draft, setDraft] = useState<VisitPreparation>();
  const [editing, setEditing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const proof = useRef<(() => Promise<boolean>) | undefined>(undefined);
  const saving = useRef(false);
  useNavigationLeaveStateRegistration({
    canLeave: !busy,
    hasUnsavedChanges: editing,
    isRecording: false,
    hasOngoingOperation: busy,
    revision: attempt,
    inputRevision: 0,
  });
  useEffect(() => {
    let live = true;
    const witness = bindLocalProtectedDataGeneration();
    const current = async () =>
      live &&
      AppState.currentState === 'active' &&
      (await witness?.()) === true &&
      live;
    proof.current = current;
    const subscription = AppState.addEventListener('change', phase => {
      // Retire both loaded content and an unsaved draft on backgrounding.
      if (phase !== 'active') {
        live = false;
        setDraft(undefined);
        setLoaded(undefined);
        setEditing(false);
      } else if (!live) {
        setAttempt(value => value + 1);
      }
    });
    async function load() {
      setFailed(false);
      setBusy(false);
      if (!(await current())) throw new Error('Protected data unavailable.');
      const {
        openLocalStorage,
        isCurrentLocalRecordRepository,
      }: typeof import('../storage/secureDatabase') = require('../storage/secureDatabase');
      const records = await openLocalStorage();
      const owned = async () =>
        (await current()) && isCurrentLocalRecordRepository(records);
      if (!(await owned())) throw new Error('Protected data unavailable.');
      const result = await readVisitPreparation(records, appointment.id);
      if (!result.token || !(await owned()))
        throw new Error('Protected data unavailable.');
      proof.current = owned;
      setLoaded(result);
      setDraft({
        appointmentDate:
          result.preparation?.appointmentDate ?? appointment.effectiveAt,
        questions: mergePreparationQuestions(
          saved,
          result.preparation?.questions ?? [],
        ),
        sourceIds: result.preparation?.sourceIds ?? [],
        note: result.preparation?.note ?? '',
      });
    }
    load().catch(() => {
      if (live) setFailed(true);
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, [appointment.id, appointment.effectiveAt, saved, attempt]);

  async function save() {
    const current = proof.current;
    if (!current || !draft || !loaded || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (!loaded.token || !(await current()))
        throw new Error('Protected data unavailable.');
      const records = loaded.token.records;
      const token = await saveVisitPreparation(
        records,
        appointment.id,
        appointment.effectiveAt,
        loaded.token,
        draft,
        current,
      );
      if (await current()) {
        setLoaded({ ...loaded, token, preparation: draft });
        setEditing(false);
      }
    } catch {
      const ownsDraft = await current();
      if (proof.current === current) {
        if (!ownsDraft) {
          setLoaded(undefined);
          setDraft(undefined);
          setEditing(false);
        }
        setFailed(true);
      }
    } finally {
      saving.current = false;
      if (proof.current === current) setBusy(false);
    }
  }

  function setQuestion(
    index: number,
    patch: Partial<VisitPreparation['questions'][number]>,
  ) {
    setDraft(
      value =>
        value && {
          ...value,
          questions: value.questions.map((row, i) =>
            i === index ? { ...row, ...patch } : row,
          ),
        },
    );
  }

  function move(index: number, offset: number) {
    const target = index + offset;
    if (busy || !draft || !draft.questions[index] || !draft.questions[target])
      return;
    const questions = [...draft.questions];
    [questions[index], questions[target]] = [
      questions[target]!,
      questions[index]!,
    ];
    setDraft({ ...draft, questions });
    // Keep the spoken result outside the state updater so React cannot replay it.
    AccessibilityInfo.announceForAccessibility(
      t('visitPreparation.moved', { from: index + 1, to: target + 1 }),
    );
  }

  const reload = () => setAttempt(value => value + 1);
  const close = () => {
    setEditing(false);
    setDraft(undefined);
    reload();
  };
  return {
    loaded,
    draft,
    editing,
    failed,
    busy,
    setDraft,
    setEditing,
    reload,
    close,
    save,
    setQuestion,
    move,
  };
}
