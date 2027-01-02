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
  'settings.automaticMemory.title': '대화에서 기억 자동 저장',
  'settings.automaticMemory.description':
    '대화에서 직접 말한 내용 중 앞으로도 쓸모 있는 것을 AI가 스스로 골라 이 기기의 기억에 바로 저장해요. 병력, 알레르기, 복용 약, 가족력 같은 건강 정보와 선호, 습관, 계획이 포함돼요. 비밀번호, 인증 정보, 주민등록번호 같은 식별 번호는 저장하지 않아요. 저장된 기억은 AI가 답할 때 필요하면 찾아 읽어요. 외부 AI를 쓰면 동의한 범위에서 전송돼요.',
  'settings.automaticMemory.retention':
    '끄면 AI가 스스로 저장하지 않아요. 직접 기억해 달라고 하면 그때는 저장해요. 이미 저장된 기억은 기억 화면에서 보고 삭제할 수 있어요.',
  'settings.automaticMemory.checking': '설정을 확인하는 중…',
  'settings.automaticMemory.enabling': '켜는 중…',
  'settings.automaticMemory.disabling': '끄는 중…',
  'settings.automaticMemory.unavailable': '저장 설정을 확인할 수 없어요.',
  'settings.automaticMemory.enableError':
    '자동 저장이 켜졌는지 확인할 수 없어요.',
  'settings.automaticMemory.disableError':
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
