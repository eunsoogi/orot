/** Localized copy for appointment reminder and destructive cancellation actions. */
export const appointmentActionsKo = {
  'visitPreparation.edit': '진료 준비 편집',
  'visitPreparation.question': '질문 {number}',
  'visitPreparation.include': '진료 질문에 포함',
  'visitPreparation.exclude': '진료 질문에서 제외',
  'visitPreparation.includeQuestion': '질문 {number}번을 진료 질문에 포함',
  'visitPreparation.excludeQuestion': '질문 {number}번을 진료 질문에서 제외',
  'visitPreparation.up': '위로 이동',
  'visitPreparation.down': '아래로 이동',
  'visitPreparation.upQuestion': '질문 {number} 위로 이동',
  'visitPreparation.downQuestion': '질문 {number} 아래로 이동',
  'visitPreparation.moved': '질문 {from}번을 {to}번 위치로 옮겼어요.',
  'visitPreparation.references': '참고 기록',
  'visitPreparation.untitledRecord': '제목 없는 기록',
  'visitPreparation.missingRecord': '삭제됐거나 열 수 없는 기록',
  'visitPreparation.note': '진료 후 메모',
  'visitPreparation.noNote': '작성한 메모가 없어요.',
  'visitPreparation.rescheduled':
    '예약 날짜가 바뀌었어요. 준비를 처음 저장한 날짜',
  'visitPreparation.unavailable': '지금은 보호된 진료 준비를 열 수 없어요.',
  'visitPreparation.saveFailed':
    '편집 내용을 저장하지 못했어요. 다시 시도하거나 화면을 다시 열어 최신 내용을 확인해 주세요.',

  'appointments.cancelConfirmation.title': '예약을 취소할까요?',
  'appointments.cancelConfirmation.message':
    '{clinic} 예약을 취소해요. 취소 후에도 예약 내역에서 확인할 수 있어요.',
  'appointments.cancelConfirmation.keep': '예약 유지',
  'appointments.reminder.title': '진료 준비 알림',
  'appointments.actions.add': '예약 추가',
  'appointments.actions.edit': '수정',
  'appointments.actions.cancel': '예약 취소',
  'appointments.actions.cancelForClinic': '{clinic} 예약 취소',
  'appointments.actions.save': '저장',
  'appointments.actions.saving': '저장 중…',
  'appointments.actions.close': '닫기',
  'appointments.preparation.retry': '다시 확인',
  'appointments.preparation.preparationTitle': '진료 준비',
  'appointments.preparation.changed':
    '예약을 확인하지 못했거나 예약이 바뀌었어요. 일정에서 최신 내용을 확인해 주세요.',
  'appointments.preparation.untitled': '예약',
  'appointments.preparation.savedQuestions': '이 예약에 저장한 질문',
  'appointments.preparation.noQuestions':
    '저장한 질문이 없어요. 진료 전에 확인할 질문과 필요한 기록을 정리해 주세요.',
  'appointments.preparation.prepareRecords':
    '최근 증상 변화, 복용 정보와 확인할 기록을 준비해 주세요.',
  'appointments.preparation.unsupportedGeneration':
    '이 예약의 AI 질문 생성은 지원하지 않아요. AI 질문은 시작 전인 Calendar 연결 예약에서 준비할 수 있어요. 일정에서 예약을 확인하고 기록한 증상과 저장 질문을 진료에 활용해 주세요.',
  'appointments.preparation.openSchedule': '일정에서 예약 확인',
  'appointments.preparation.loading': '예약을 확인하고 있어요.',
  'appointments.preparation.oneReminder':
    '진료 준비 알림 · 한 예약에만 설정할 수 있어요.',
  'appointments.preparation.lockScreenPrivacy':
    '잠금 화면에는 예약 내용 없이 준비 안내만 표시해요.',
  'appointments.preparation.hourBefore': '1시간 전 알림',
  'appointments.preparation.dayBefore': '하루 전 알림',
  'appointments.preparation.scheduled': '알림이 설정되었어요.',
  'appointments.preparation.unscheduled':
    '알림이 예약되지 않았어요. 시간과 알림 권한을 확인해 주세요.',
  'appointments.preparation.disableReminder': '알림 끄기',
  'appointments.preparation.permissionDenied':
    '알림 권한이 없어요. 설정에서 Orot 알림을 허용해 주세요.',
  'appointments.preparation.updateFailed':
    '알림을 갱신하지 못했어요. 다시 설정하거나 꺼 주세요.',
} as const;
