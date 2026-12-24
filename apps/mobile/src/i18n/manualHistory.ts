// The shared date sheet started as the manual history sheet; its copy is registered here.
import { dateSelectionKo } from './dateSelection';

export const manualHistoryKo = {
  ...dateSelectionKo,
  'settings.dailyReportMemory.viewOnly': '저장된 설정은 지금 변경할 수 없어요.',
  'settings.dailyReportMemory.title': '일일 보고서 링크 자동 보관',
  'settings.dailyReportMemory.description':
    '켜면 대화에서 직접 요청해 새로 완성한 일일 보고서의 링크만 기기의 보호된 기억에 보관해요. 이전 보고서나 알림으로 만든 보고서는 추가하지 않아요. 이 설정을 바꿔도 AI가 스스로 찾아 읽을 수 있는 내용은 바뀌지 않아요.',
  'settings.dailyReportMemory.retention':
    '끄면 새 링크를 만들지 않아요. 기존 링크와 보고서는 그대로 남아요. 원본 보고서나 연결된 대화를 삭제하면 링크도 사라져요.',
  'settings.automaticMemory.title': '답변 방식 선호 자동 저장',
  'settings.automaticMemory.description':
    '이 설정을 켜면 직접 말한 답변 길이, 언어 등 일부 선호를 이 기기의 보호된 메모에 자동으로 저장할 수 있어요. 이 설정으로 건강 정보를 저장하거나 AI 외부 전송 권한을 바꾸지는 않아요.',
  'settings.automaticMemory.backup':
    '이미 저장된 메모는 암호화된 iOS 기기 백업에 포함될 수 있어요. 자동 저장 허가는 다른 기기로 옮겨지지 않아요.',
  'settings.automaticMemory.recovery':
    '복원한 뒤에도 이 상태라면, 자동 저장을 끈 다음 이 기기에서 다시 켤 수 있어요. 자동 저장을 꺼도 기존 메모는 지워지지 않아요.',
  'settings.automaticMemory.retention':
    '끄면 새 메모를 만들지 않아요. 이미 저장된 메모는 직접 삭제할 수 있어요.',
  'settings.automaticMemory.off': '꺼짐',
  'settings.automaticMemory.on': '켜짐',
  'settings.automaticMemory.checking': '설정을 확인하는 중…',
  'settings.automaticMemory.enabling': '켜는 중…',
  'settings.automaticMemory.disabling': '끄는 중…',
  'settings.automaticMemory.enable': '자동 저장 켜기',
  'settings.automaticMemory.disable': '자동 저장 끄기',
  'settings.automaticMemory.retry': '상태 다시 확인',
  'settings.automaticMemory.unavailable': '저장 설정을 확인할 수 없어요.',
  'settings.automaticMemory.enableError':
    '자동 저장이 켜졌는지 확인할 수 없어요.',
  'settings.automaticMemory.disableError':
    '자동 저장이 꺼졌는지 확인할 수 없어요. 다시 꺼 주세요.',
  'settings.routineMemory.title': '대화에서 기억 자동 저장',
  'settings.routineMemory.description':
    '읽기나 공부처럼 직접 말한 일부 반복 습관을 이 기기의 보호된 메모에만 자동으로 저장해요. 건강 기록이나 AI 답변은 이 설정으로 저장하지 않아요. 이 설정으로 저장한 메모 자체는 AI에 전송되거나 답변에 쓰이지 않아요. 같은 내용이 이전 대화나 다른 기억에 남아 있으면 AI가 찾아 읽을 수 있어요. 대화 전송 설정은 바뀌지 않아요.',
  'settings.routineMemory.retention':
    '끄면 새 습관 메모를 만들지 않아요. 이미 저장된 메모는 직접 삭제할 수 있어요.',
  'settings.routineMemory.backup':
    '이미 저장된 습관 메모는 암호화된 iOS 백업에 포함될 수 있어요. 이 설정의 허가는 다른 기기로 옮겨지지 않아요.',
  'settings.routineMemory.recovery':
    '복원 후 상태를 확인할 수 없으면 이 설정을 끈 다음 이 기기에서 다시 켤 수 있어요.',
  'settings.routineMemory.off': '습관 자동 저장 꺼짐',
  'settings.routineMemory.on': '습관 자동 저장 켜짐',
  'settings.routineMemory.checking': '습관 저장 설정을 확인하는 중…',
  'settings.routineMemory.enabling': '습관 자동 저장을 켜는 중…',
  'settings.routineMemory.disabling': '습관 자동 저장을 끄는 중…',
  'settings.routineMemory.enable': '습관 자동 저장 켜기',
  'settings.routineMemory.disable': '습관 자동 저장 끄기',
  'settings.routineMemory.retry': '습관 저장 설정 다시 확인',
  'settings.routineMemory.unavailable': '습관 저장 설정을 확인할 수 없어요.',
  'settings.routineMemory.enableError':
    '습관 자동 저장이 켜졌는지 확인할 수 없어요.',
  'settings.routineMemory.disableError':
    '습관 자동 저장이 꺼졌는지 확인할 수 없어요. 다시 꺼 주세요.',
  'settings.authoredNoteMemory.title': '내가 말한 내용 자동 저장',
  'settings.authoredNoteMemory.description':
    'AI가 앞으로도 유용하다고 판단한 내 프로젝트, 계획, 관심사처럼 직접 말한 내용을 이 기기의 보호된 메모에 자동으로 저장해요. AI 답변, 건강 정보, 개인정보, 비밀번호는 저장 대상으로 삼지 않아요. 이 설정으로 저장한 메모 자체는 AI에 전송되거나 답변에 쓰이지 않아요. 같은 내용이 이전 대화나 다른 기억에 남아 있으면 AI가 찾아 읽을 수 있어요. 대화 전송 설정은 바뀌지 않아요.',
  'settings.authoredNoteMemory.retention':
    '끄면 새 메모를 자동으로 저장하지 않아요. 이미 저장된 메모는 기록에서 직접 삭제할 수 있어요.',
  'settings.authoredNoteMemory.backup':
    '저장된 메모는 암호화된 iOS 백업에 포함될 수 있지만 이 허가는 다른 기기로 옮겨지지 않아요.',
  'settings.authoredNoteMemory.recovery':
    '복원 후 상태를 확인할 수 없으면 이 설정을 끈 다음 이 기기에서 다시 켤 수 있어요.',
  'settings.authoredNoteMemory.off': '내가 말한 내용 자동 저장 꺼짐',
  'settings.authoredNoteMemory.on': '내가 말한 내용 자동 저장 켜짐',
  'settings.authoredNoteMemory.checking': '자동 저장 설정을 확인하는 중…',
  'settings.authoredNoteMemory.enabling': '자동 저장을 켜는 중…',
  'settings.authoredNoteMemory.disabling': '자동 저장을 끄는 중…',
  'settings.authoredNoteMemory.enable': '내가 말한 내용 자동 저장 켜기',
  'settings.authoredNoteMemory.disable': '내가 말한 내용 자동 저장 끄기',
  'settings.authoredNoteMemory.retry': '자동 저장 설정 다시 확인',
  'settings.authoredNoteMemory.unavailable':
    '자동 저장 설정을 확인할 수 없어요.',
  'settings.authoredNoteMemory.enableError':
    '자동 저장이 켜졌는지 확인할 수 없어요.',
  'settings.authoredNoteMemory.disableError':
    '자동 저장이 꺼졌는지 확인할 수 없어요. 다시 꺼 주세요.',
  'settings.visitQuestionsLinkMemory.title': '진료 질문 링크 자동 보관',
  'settings.visitQuestionsLinkMemory.description':
    '켜면 대화에서 직접 요청해 새로 만든 진료 질문 목록의 원본 링크만 이 기기의 보호된 기억에 추가 확인 창 없이 보관해요. 생성된 질문 문장을 사용자 사실로 복사하지 않아요. 이 설정을 바꿔도 AI가 스스로 찾아 읽을 수 있는 내용은 바뀌지 않아요.',
  'settings.visitQuestionsLinkMemory.retention':
    '끄면 새 링크를 자동으로 보관하지 않아요. 이미 보관한 링크와 원본 진료 질문은 남으며, 연결된 예약이나 대화를 삭제하면 접근이 함께 회수돼요.',
  'settings.visitQuestionsLinkMemory.backup':
    '보관한 링크 목록은 암호화된 기기 백업에 포함될 수 있지만 이 허가는 다른 기기로 옮겨지지 않아요.',
  'settings.visitQuestionsLinkMemory.recovery':
    '복원 후 상태를 확인할 수 없으면 이 설정을 끈 다음 이 기기에서 다시 켤 수 있어요.',
  'settings.visitQuestionsLinkMemory.off': '진료 질문 링크 자동 보관 꺼짐',
  'settings.visitQuestionsLinkMemory.on': '진료 질문 링크 자동 보관 켜짐',
  'settings.visitQuestionsLinkMemory.checking':
    '진료 질문 링크 보관 설정을 확인하는 중…',
  'settings.visitQuestionsLinkMemory.enabling':
    '진료 질문 링크 자동 보관을 켜는 중…',
  'settings.visitQuestionsLinkMemory.disabling':
    '진료 질문 링크 자동 보관을 끄는 중…',
  'settings.visitQuestionsLinkMemory.enable': '진료 질문 링크 자동 보관 켜기',
  'settings.visitQuestionsLinkMemory.disable': '진료 질문 링크 자동 보관 끄기',
  'settings.visitQuestionsLinkMemory.retry':
    '진료 질문 링크 보관 설정 다시 확인',
  'settings.visitQuestionsLinkMemory.unavailable':
    '진료 질문 링크 보관 설정을 확인할 수 없어요.',
  'settings.visitQuestionsLinkMemory.enableError':
    '진료 질문 링크 자동 보관이 켜졌는지 확인할 수 없어요.',
  'settings.visitQuestionsLinkMemory.disableError':
    '진료 질문 링크 자동 보관이 꺼졌는지 확인할 수 없어요. 다시 꺼 주세요.',
  'manualHistory.title': '과거 건강 기록',
  'manualHistory.subtitle':
    '진단, 시술, 복용 관련 내용과 건강 정보를 이 기기에 기록해요.',
  'manualHistory.provenance':
    '직접 입력한 기록이며 의료진이 확인한 정보가 아니에요.',
  'manualHistory.loading': '건강 기록을 불러오는 중…',
  'manualHistory.empty': '아직 과거 건강 기록이 없어요.',
  'manualHistory.retry': '다시 시도',
  'manualHistory.back': '뒤로',
  'manualHistory.add': '건강 기록 추가',
  'manualHistory.kind.diagnosis_history': '진단 또는 과거 병력',
  'manualHistory.kind.procedure': '시술 또는 수술',
  'manualHistory.kind.medication_context': '복용약 관련 내용',
  'manualHistory.kind.note': '자유 메모',
  'manualHistory.status': '직접 입력 {review}',
  'manualHistory.review.unreviewed': '미확인',
  'manualHistory.review.needs_review': '확인 필요',
  'manualHistory.review.reviewed': '확인됨',
  'manualHistory.date.known': '기준일: {date}',
  'manualHistory.date.unknown': '기준일을 모름',
  'manualHistory.details': '상세 내용과 수정 이력',
  'manualHistory.form.newTitle': '건강 기록 추가',
  'manualHistory.form.correctTitle': '건강 기록 수정',
  'manualHistory.form.kind': '기록 종류',
  'manualHistory.form.required': '(필수)',
  'manualHistory.form.chooseDate': '달력에서 날짜 선택',
  'manualHistory.form.datePickerError':
    '달력을 열 수 없어요. 다시 시도해 주세요.',
  'manualHistory.form.calendarMonth': '{year}년 {month}월',
  'manualHistory.form.previousMonth': '이전 달',
  'manualHistory.form.nextMonth': '다음 달',
  'manualHistory.form.titleLabel': '제목',
  'manualHistory.form.titlePlaceholder': '제목',
  'manualHistory.form.detailsLabel': '상세 내용',
  'manualHistory.form.detailsPlaceholder': '상세 내용',
  'manualHistory.form.dateLabel': '기준일',
  'manualHistory.form.datePlaceholder': 'YYYY-MM-DD',
  'manualHistory.form.dateUnknownSelected': '기준일을 알 수 없어요',
  'manualHistory.form.enterKnownDate': '기준일 입력하기',
  'manualHistory.form.markDateUnknown': '기준일 모름',
  'manualHistory.form.correctionNoteLabel': '수정 사유 (선택)',
  'manualHistory.form.correctionNotePlaceholder':
    '수정한 이유를 간단히 적어 주세요',
  'manualHistory.form.validation.required': '제목과 상세 내용을 입력해 주세요.',
  'manualHistory.form.validation.date':
    '올바른 기준일을 입력하거나 기준일 모름을 선택해 주세요.',
  'manualHistory.form.saving': '저장 중…',
  'manualHistory.form.saveCorrection': '수정 내용 저장',
  'manualHistory.form.save': '저장',
  'manualHistory.form.close': '취소',
  'manualHistory.detail.title': '기록 상세',
  'manualHistory.detail.correctionHistory': '수정 이력',
  'manualHistory.detail.currentVersion': '현재 내용',
  'manualHistory.detail.earlierVersion': '이전 내용',
  'manualHistory.detail.recordedAt': '기록 시각: {date}',
  'manualHistory.detail.correctionNote': '수정 메모: {note}',
  'manualHistory.detail.correct': '이 기록 수정하기',
  'manualHistory.detail.close': '상세 닫기',
  'manualHistory.detail.delete': '기록 삭제',
  'manualHistory.detail.confirmDelete':
    '이 기록과 모든 수정 이력을 삭제할까요? 삭제한 기록은 복구할 수 없어요.',
  'manualHistory.detail.confirmDeleteAction': '기록과 수정 이력 삭제',
  'manualHistory.detail.cancelDelete': '취소',
  'manualHistory.notice.saved': '건강 기록을 저장했어요.',
  'manualHistory.notice.corrected':
    '수정 내용을 저장했어요. 이전 내용도 보존했어요.',
  'manualHistory.notice.deleted': '기록과 수정 이력을 삭제했어요.',
  'manualHistory.error.load':
    '건강 기록을 불러오지 못했어요. 다시 시도해 주세요.',
  'manualHistory.error.history':
    '수정 이력을 불러오지 못했어요. 다시 시도해 주세요.',
  'manualHistory.error.save':
    '건강 기록을 저장하지 못했어요. 다시 시도해 주세요.',
  'manualHistory.error.delete': '기록을 삭제하지 못했어요. 다시 시도해 주세요.',
  'manualHistory.error.correctedHistory':
    '수정 내용은 저장했지만 이력을 불러오지 못했어요. 다시 열어 확인해 주세요.',
  'manualHistory.error.open': '건강 기록을 열지 못했어요. 다시 시도해 주세요.',
} as const;
