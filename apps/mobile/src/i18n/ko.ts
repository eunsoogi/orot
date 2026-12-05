import { appointmentActionsKo } from './appointmentActionsKo';
import { localizedCopyKo } from './localizedCopy';
import { commonObservationsKo } from './healthkitCommonObservations';
import { bloodPressureKo } from './healthkitBloodPressure';
import { healthkitUnifiedImportKo } from './healthkitUnifiedImport';
import { aiFeatureCatalogsKo } from './aiFeatureCatalogs';
import { medicalAppointmentsKo } from './medicalAppointments';
import { medicalDocumentOriginalPhotoKo } from './medicalDocumentOriginalPhoto';
import { backupKo } from './backupKo';
import { recordingKo } from './recordingKo';
import { providerAccountsKo } from './providerAccounts';
import { healthRecordsKo } from './healthRecords';
import { healthkitSettingsKo } from './healthkitSettings';
import { probeKo } from './probeKo';
import { manualHistoryKo } from './manualHistory';
import { overviewKo } from './overview';
import { medicalDocumentSaveErrorsKo } from './medicalDocumentSaveErrors';
import { medicalDocumentExamDateKo } from './medicalDocumentExamDateKo';
import { chartsKo } from './charts';
import { assistantAppearanceKo } from './assistantAppearance';
import { replyNotificationKo } from './replyNotificationKo';
export const ko = {
  ...appointmentActionsKo,
  ...localizedCopyKo,
  ...assistantAppearanceKo,
  ...chartsKo,
  ...replyNotificationKo,
  ...overviewKo,
  ...probeKo,
  ...manualHistoryKo,
  ...medicalDocumentOriginalPhotoKo,
  ...backupKo,
  'app.welcome.title': '오롯',
  'app.welcome.message': '흩어진 건강 기록을 한곳에 모아요',
  'overview.greeting': '오늘도 나를 위한 기록',
  'overview.nextAppointment': '다음 진료',
  'overview.prepareVisit': '진료 준비하기',
  'overview.noAppointment': '예정된 진료가 없어요. 일정을 확인해 보세요.',
  'overview.recentRecord': '최근 기록',
  'overview.noRecentRecord': '아직 저장된 기록이 없어요.',
  'navigation.tabs.overview': '한눈에',
  'navigation.tabs.overviewAccessibility': '한눈에 탭',
  'navigation.tabs.records': '기록',
  'navigation.tabs.recordsAccessibility': '기록 탭',
  'navigation.tabs.conversation': '대화',
  'navigation.tabs.conversationAccessibility': '대화 탭',
  'navigation.tabs.settings': '설정',
  'navigation.tabs.settingsAccessibility': '설정 탭',
  'records.title': '기록',
  'records.importHeading': '의료 문서 가져오기',
  'records.importFiles': '파일에서 가져오기',
  'records.importPhotos': '사진에서 가져오기',
  'records.newRecording': '새 상담 녹음',
  'records.myMaterials': '내 자료',
  'records.recent.collapse': '접기',
  'records.recent.loading': '최근 기록을 불러오는 중…',
  'records.recent.loadError': '최근 기록을 불러오지 못했어요.',
  'records.recent.empty': '아직 최근 기록이 없어요.',
  'records.recent.medicalDocument': '의료 문서',
  'records.recent.today': '{date} (오늘)',
  'records.recent.yesterday': '{date} (어제)',
  'records.recent.unknownDate': '날짜를 확인할 수 없음',
  'records.import': '기록 가져오기',
  'records.recordings': '진료 녹음',
  'records.savedRecordingsSummary': '녹음과 전사 내용을 확인해요.',
  'records.healthRecords': '가져온 건강 기록',
  'medicalDocument.import.title': '파일에서 의료 문서 가져오기',
  'medicalDocument.import.photos': '사진에서 의료 문서 가져오기',
  'medicalDocument.import.photosSummary':
    '선택한 사진의 글자를 기기에서 읽어요.',
  'medicalDocument.import.photosOpening': '사진을 선택해 주세요.',
  'medicalDocument.import.summary':
    '텍스트 PDF 또는 텍스트 파일을 출처와 함께 저장해요.',
  'medicalDocument.import.opening': '문서를 선택해 주세요.',
  'medicalDocument.review.title': '문서 내용 확인',
  'medicalDocument.review.content': '가져올 문서 내용',
  'medicalDocument.review.description':
    '내용을 확인한 뒤 저장해 주세요. 진단과 약 변경은 자동으로 확정되지 않아요.',
  'medicalDocument.review.page': '{page}쪽',
  'medicalDocument.review.save': '기록으로 저장',
  'medicalDocument.review.saving': '저장 중…',
  'medicalDocument.review.cancel': '가져오지 않기',
  'medicalDocument.review.saved': '문서와 출처를 저장했어요.',
  'medicalDocument.review.duplicate': '같은 문서가 이미 저장되어 있어요.',
  'medicalDocument.error.scannedPdfUnsupported':
    '선택할 수 있는 텍스트가 없는 PDF 페이지는 지원하지 않아요. 텍스트 PDF나 텍스트 파일을 선택해 주세요. OCR은 후속 작업이에요.',
  'medicalDocument.error.unsupportedDocument':
    'PDF 또는 UTF-8 텍스트 파일을 선택해 주세요.',
  'medicalDocument.error.unsupportedTextEncoding':
    '텍스트 파일을 UTF-8로 읽을 수 없어요.',
  'medicalDocument.error.emptyDocument': '문서에서 가져올 텍스트가 없어요.',
  'medicalDocument.error.fileProtectionUnavailable':
    '원문 파일의 보호 설정을 확인하지 못해 저장하지 않았어요.',
  'medicalDocument.error.cleanupFailed':
    '원문 파일을 안전하게 정리하지 못했어요. 다시 시도해 주세요.',
  'medicalDocument.error.importFailed':
    '문서를 불러오지 못했어요. 파일이 열리는지 확인해 주세요.',
  'medicalDocument.source.libraryTitle': '저장된 의료 문서',
  'medicalDocument.source.importedLibraryTitle': '가져온 의료 문서',
  'medicalDocument.source.loading': '저장된 문서를 불러오고 있어요.',
  'medicalDocument.source.opening': '문서 내용을 불러오고 있어요.',
  'medicalDocument.source.emptyList': '저장된 의료 문서가 없어요.',
  'medicalDocument.source.loadError': '저장된 문서를 불러오지 못했어요.',
  'medicalDocument.source.notFound': '문서를 찾을 수 없어요.',
  'medicalDocument.source.back': '문서 목록으로',
  'medicalDocument.source.untitled': '제목 없는 문서',
  'medicalDocument.source.importedAt': '가져온 날짜 {date}',
  'medicalDocument.source.empty': '저장된 텍스트 내용이 없어요.',
  'medicalDocument.source.status.reviewed': '검토 완료',
  'medicalDocument.source.status.needsReview': '확인이 필요해요.',
  'medicalDocument.source.status.unreviewed': '아직 검토되지 않았어요.',
  'medicalDocument.source.documentRange': '{page}쪽 · 위치 {start}–{end}',
  'medicalDocument.source.textRange': '위치 {start}–{end}',
  'medicalDocument.source.page': '{page}쪽',
  'medicalDocument.source.noLocator': '위치 정보 없음',
  'schedule.title': '일정',
  'schedule.subtitle': '일정을 확인하고 진료를 준비해요.',
  'schedule.manageAppointments': '예약 관리',
  'schedule.classifyAppointments': '일정 분류',
  'settings.title': '설정',
  'settings.notifications': '알림',
  'settings.memory': '기억',
  'settings.privacyPolicy': '개인정보 처리 방침',
  'settings.informationFor': '{title} 정보',
  'settings.summary': '내 기록과 연결을 관리해요.',
  'settings.provider': 'AI 제공자와 모델',
  'settings.providerSummary': '선택한 AI 관리',
  'settings.accounts': '연결된 계정',
  'settings.accountsSummary': '계정 연결 상태 확인',
  'settings.permissions': '권한',
  'settings.permissionGuidance':
    '마이크, 음성 인식, 캘린더, 건강 기록 접근은 기능을 사용할 때 필요한 범위에서 요청해요. 권한 변경은 iOS 설정에서 할 수 있어요.',
  'settings.calendarPrivacy': '캘린더',
  'settings.healthPrivacy': '건강 앱',
  'settings.aiPrivacy': 'AI 처리',
  'settings.permission.microphoneTitle': '마이크',
  'settings.permission.speechRecognitionTitle': '음성 인식',
  'settings.permission.microphone': '녹음할 때 요청',
  'settings.permission.speechRecognition': '전사할 때 요청',
  'settings.permission.healthData': '선택한 기록만',
  'settings.permission.calendar': '일정을 가져올 때 요청',
  'settings.externalTransfer': 'AI 외부전송',
  'settings.externalTransferSummary':
    '같은 계정·AI에서 같은 기능으로 같은 종류와 범위의 정보를 전송할 때에는 한 번만 동의받아요. 동의 내역에는 전송 원문 대신 해시값만 저장해요.',
  'settings.openSystemSettings': 'iOS 설정에서 관리',
  'settings.openSystemSettingsError':
    'iOS 설정을 열지 못했어요. 설정 앱에서 오롯의 권한을 확인해 주세요.',
  'app.welcome.started': '이제 시작할 수 있어요.',
  'app.actions.getStarted': '시작하기',
  'app.actions.appointments': '예약',
  'app.actions.recording': '상담 녹음',
  ...recordingKo,
  'appointments.title': '예약',
  'appointments.opening': '예약 정보를 준비하고 있어요…',
  'appointments.openError': '예약을 열지 못했어요. 다시 시도해 주세요.',
  'appointments.retry': '다시 시도',
  'appointments.description': '진료 예약 정보를 이 기기에 저장해요.',
  'appointments.detail.title': '예약 상세',
  'appointments.nextVisit': '다음 진료',
  'appointments.section.upcoming': '예정된 진료',
  'appointments.section.history': '지난 진료 및 취소된 예약',
  'appointments.status.past': '지난 예약',
  'appointments.detail.selectPrompt': '예약을 선택하면 상세 정보가 표시돼요.',
  'appointments.loadError': '예약을 불러오지 못했어요. 다시 시도해 주세요.',
  'appointments.loading': '예약을 불러오는 중…',
  'appointments.empty': '등록된 예약이 없어요.',
  'appointments.fallbackTitle': '예약',
  'appointments.localTime': '현지 시간',
  'appointments.status.scheduled': '예정',
  'appointments.status.rescheduled': '일정 변경',
  'appointments.status.completed': '완료',
  'appointments.status.cancelled': '취소됨',
  'appointments.validation.clinicRequired': '병원 또는 진료과를 입력해 주세요.',
  'appointments.validation.dateTimeInvalid':
    '올바른 날짜와 시간을 입력해 주세요.',
  'appointments.errors.invalidTime': '예약 시간 정보가 올바르지 않아요.',
  'appointments.saveError': '예약을 저장하지 못했어요. 다시 시도해 주세요.',
  'appointments.cancelError': '예약을 취소하지 못했어요. 다시 시도해 주세요.',
  'appointments.saved': '예약을 저장했어요.',
  'appointments.updated': '예약을 수정했어요.',
  'appointments.cancelled': '예약을 취소했어요.',
  'appointments.form.editTitle': '예약 수정',
  'appointments.form.newTitle': '새 예약',
  'appointments.form.clinicLabel': '병원 또는 진료과',
  'appointments.form.dateLabel': '예약 날짜',
  'appointments.form.timeLabel': '예약 시간',
  'appointments.form.timezoneHint':
    '날짜와 시간은 기기의 현지 시간대로 표시돼요.',
  'appointments.form.noteLabel': '메모 (선택)',
  'calendar.title': '캘린더 연결',
  'calendar.description':
    '예정된 일정은 이 기기에서만 확인해요. 외래 일정은 직접 선택하고 확인해 주세요.',
  'calendar.permissionExplanation':
    'iOS는 일정을 읽을 때 캘린더 전체 접근(읽기 및 쓰기)을 요구해요. 오롯 앱은 선택한 일정 정보만 이 기기에 저장하고, 캘린더를 수정하거나 삭제하지 않아요.',
  'calendar.connect': '캘린더 일정 불러오기',
  'calendar.chooseAnother': '다른 일정 선택',
  'calendar.loading': '캘린더 일정을 확인하고 있어요…',
  'calendar.empty': '조회된 일정이 없어요.',
  'calendar.emptyQueryNote':
    '이미 시작했지만 이 날짜까지 이어지는 일정은 조회되지 않을 수 있어요.',
  'calendar.outsideQueryRange':
    '이 날짜는 캘린더 조회 기간 밖이라 일정이 모두 표시되지 않을 수 있어요.',
  'calendar.resultsMayBeIncomplete':
    '일정이 많아 일부 날짜의 일정이 표시되지 않았을 수 있어요.',
  'calendar.candidateHint':
    '목록의 일정은 모두 후보예요. 오롯 앱은 의료 일정으로 판단하지 않아요.',
  'calendar.selectEvent': '이 일정 선택',
  'calendar.selectedEvent': '선택됨',
  'calendar.confirmPrompt': '이 일정을 다음 외래 방문으로 확인할까요?',
  'calendar.reconfirmPrompt': '변경된 일정 정보를 확인한 뒤 다시 저장할까요?',
  'calendar.confirm': '다음 외래 방문으로 확인',
  'calendar.reconfirm': '변경된 일정으로 다시 확인',
  'calendar.saving': '저장 중…',
  'calendar.cancelSelection': '다른 일정 고르기',
  'calendar.confirmed': '다음 외래 방문을 저장했어요.',
  'calendar.loadError': '캘린더 일정을 불러오지 못했어요. 다시 시도해 주세요.',
  'calendar.verifyError':
    '연결한 캘린더 일정을 확인하지 못했어요. 다시 시도해 주세요.',
  'calendar.confirmError':
    '다음 외래 방문을 저장하지 못했어요. 다시 시도해 주세요.',
  'calendar.accessDenied':
    '캘린더 접근을 허용하지 않았어요. 설정에서 권한을 바꾼 뒤 다시 시도해 주세요.',
  'calendar.accessRestricted': '이 기기에서는 캘린더에 접근할 수 없어요.',
  'calendar.fullAccessRequired':
    '캘린더 일정을 읽으려면 전체 접근 권한이 필요해요. 설정에서 읽기 및 쓰기 접근을 허용해 주세요.',
  'calendar.tryAgainAfterPermission':
    '권한을 확인할 수 없어요. 다시 시도해 주세요.',
  'calendar.nextVisit': '다음 외래 방문',
  'calendar.today': '오늘',
  'calendar.additionalEvents': '일정 {count}개 더 있음',
  'calendar.previousMonth': '이전 달, {month}',
  'calendar.nextMonth': '다음 달, {month}',
  'calendar.eventNoTitle': '제목 없는 일정',
  'calendar.allDay': '하루 종일',
  'calendar.eventChanged':
    '연결한 캘린더 일정이 바뀌었어요. 변경 내용을 확인해 주세요.',
  'calendar.reviewChange': '변경 내용 확인',
  'calendar.eventMissing':
    '연결한 일정을 찾을 수 없어요. 삭제되었거나 일정 정보가 바뀌었을 수 있어요. 다른 일정을 선택해 확인해 주세요.',
  // Feature catalogs stay modular while the app uses one shared Korean lookup table.
  ...commonObservationsKo,
  ...bloodPressureKo,
  ...healthkitUnifiedImportKo,
  ...aiFeatureCatalogsKo,
  ...medicalAppointmentsKo,
  ...providerAccountsKo,
  ...healthRecordsKo,
  ...healthkitSettingsKo,
  ...medicalDocumentSaveErrorsKo,
  ...medicalDocumentExamDateKo,
} as const;
