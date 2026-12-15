/**
 * This feature-owned fragment is spread into the shared `ko` catalog in `ko.ts`.
 * The feature adapter resolves it with `t()` so keys and placeholders stay typed.
 */
export const medicalAppointmentsKo = {
  'medicalAppointments.readerTooSmall':
    '화면을 세로로 돌리거나 창을 키워 주세요',
  'medicalAppointments.expandReader': '전체 화면으로 내용 보기',
  'medicalAppointments.readerShort': '내용',
  'medicalAppointments.closeReader': '확대 화면 닫기',
  'medicalAppointments.startShort': '시작',
  'medicalAppointments.restartShort': '재분류',
  'medicalAppointments.confirmClassification': '캘린더 일정을 분류할까요?',
  'medicalAppointments.checkingPriorResults': '이전에 분류한 일정 확인 중',
  'medicalAppointments.reusedResults':
    '기존 분류 {reused}건 재사용 · 새로 분류 {classified}건',
  'medicalAppointments.unresolvedIdentity':
    '일정 {count}건은 같은 일정인지 확인할 수 없어 분류하지 않았어요. 캘린더에서 직접 확인해 주세요.',
  'medicalAppointments.progress': '일정 분류 중',
  'medicalAppointments.savingResults': '분류한 일정을 저장하고 있어요.',
  'medicalAppointments.reviewResults': '분류된 일정',
  'medicalAppointments.detailTitle': '제목',
  'medicalAppointments.detailDateTime': '날짜 및 시간',
  'medicalAppointments.detailCategory': '분류',
  'medicalAppointments.resultStatus': '결과 상태',
  'medicalAppointments.backToResults': '분류된 일정 목록으로 돌아가기',
  'medicalAppointments.openResultDetails': '전체 일정 및 분류 근거 보기',
  'medicalAppointments.startAgain': '다시 분류하기',
  'medicalAppointments.previousResult': '이전 페이지',
  'medicalAppointments.nextResult': '다음 페이지',
  'medicalAppointments.resultPosition': '{current} / {total}',
  'medicalAppointments.classification.medical': '의료 방문·검사 일정',
  'medicalAppointments.classification.non_medical': '일반 생활 일정',
  'medicalAppointments.classification.uncertain': '제목만으로 판단 어려움',
  'medicalAppointments.reminder.openTitle': '진료 준비',
  'medicalAppointments.reminder.stale':
    '예약이 바뀌었거나 취소되어 이 알림을 열 수 없어요. 일정에서 최신 예약을 확인해 주세요.',
  'medicalAppointments.reminder.unavailable':
    '예약을 확인하지 못했어요. 앱을 다시 열어 주세요.',
  'medicalAppointments.failure.configuration':
    'AI 호출 전 실행 설정 검증에 실패했어요.',
  'medicalAppointments.failure.input': '일정에서 AI 요청을 구성하지 못했어요.',
  'medicalAppointments.failure.incompleteResponse':
    'AI가 응답 생성을 끝내지 못했어요.',
  'medicalAppointments.failure.malformedResponse':
    'AI 응답을 분류 결과로 읽지 못했어요.',
  'medicalAppointments.failure.citations':
    'AI 응답의 일정 참조가 요청한 일정과 맞지 않아요.',
  'medicalAppointments.failure.itemCount':
    'AI가 일부 일정의 분류를 빠뜨렸어요.',
  'medicalAppointments.failure.identity':
    'AI가 일정 번호를 중복하거나 잘못 반환했어요.',
  'medicalAppointments.failure.fields':
    'AI가 분류 값이나 설명을 올바르게 반환하지 못했어요.',
  'medicalAppointments.failure.validation':
    'AI 응답에 빠지거나 중복된 일정, 또는 잘못된 분류 값이 있어요.',
  'medicalAppointments.failure.summary':
    '{batch}번째 묶음 처리 중 {seconds}초 후 중단됐어요. {reason} 완료한 분류는 유지했어요.',
  'medicalAppointments.failure.budget':
    'AI 처리 시간 또는 요청 크기 한도에 도달했어요.',
  'medicalAppointments.failure.changed':
    '분류 중 원본 일정이 바뀌었거나 다시 확인하지 못했어요.',
  'medicalAppointments.failure.consent': '이 요청의 AI 처리 승인이 필요해요.',
  'medicalAppointments.failure.response':
    'AI 응답에서 모든 일정의 분류 결과를 확인하지 못했어요.',
  'medicalAppointments.failure.provider': '선택한 AI의 응답을 받지 못했어요.',
  'medicalAppointments.title': '진료 일정 분류',
  'medicalAppointments.description': '캘린더에서 병원 일정을 찾아 가져와요.',
  'medicalAppointments.queryLimit':
    '향후 1년의 캘린더 일정을 건수 제한 없이 확인해요.',
  'medicalAppointments.incompleteCalendar':
    '일부 일정을 읽지 못해 전체 조회 범위를 확인하지 못했어요.',
  'medicalAppointments.localNotice': '기기 안에서 분류해요.',
  'medicalAppointments.remoteNotice':
    '원격 제공자를 선택하면 일정 제목과 시간은 별도 동의 후 전송됩니다.',
  'medicalAppointments.inferenceDisclosure.forCalendar':
    '진료 일정 분류에 사용할 정보를 보내요.',
  'medicalAppointments.inferenceDisclosure.forSummary':
    '증상과 기록 요약에 사용할 정보를 보내요.',
  'medicalAppointments.inferenceDisclosure.forHypotheses':
    '질환 가능성 검토에 사용할 정보를 보내요.',
  'medicalAppointments.inferenceDisclosure.forConversation':
    '기록과 대화에 사용할 정보를 보내요.',
  'medicalAppointments.inferenceDisclosure.forVisit':
    '다음 진료 질문을 준비할 정보를 보내요.',
  'medicalAppointments.inferenceDisclosure.forSearch':
    '공개 의학 문헌 검색에 사용할 검색어를 보내요.',
  'medicalAppointments.inferenceDisclosure.forWebSearch':
    'AI가 만든 검색어로 공개 웹자료를 찾아요. 개인정보가 포함되어 있는지 확인해 주세요.',
  'medicalAppointments.inferenceDisclosure.webSearchTerms': '공개 웹검색어',
  'medicalAppointments.inferenceDisclosure.webResults': '공개 웹검색 자료',
  'medicalAppointments.inferenceDisclosure.healthRecords':
    '건강, 복약, 활동, 수면, 증상 기록',
  'medicalAppointments.inferenceDisclosure.mealRecords':
    '식단 기록(식사 시각, 끼니, 메뉴 이름만 전송하며 식단 사진은 제외)',
  'medicalAppointments.inferenceDisclosure.memory': '확인한 기억',
  'medicalAppointments.inferenceDisclosure.conversation': '질문과 대화',
  'medicalAppointments.inferenceDisclosure.generatedArtifacts':
    '이전에 생성한 AI 결과',
  'medicalAppointments.inferenceDisclosure.visit': '진료 일정 제목과 시각',
  'medicalAppointments.inferenceDisclosure.literature': '공개 의학 문헌',
  'medicalAppointments.inferenceDisclosure.searchTerms':
    '증상, 약, 검사에 관한 검색어',
  'medicalAppointments.inferenceDisclosure.subtitle':
    '선택한 AI로 아래 내용을 보내요.',
  'medicalAppointments.inferenceDisclosure.account': '연결한 ChatGPT 계정',
  'medicalAppointments.inferenceDisclosure.selectedModel': '사용할 AI',
  'medicalAppointments.inferenceDisclosure.information': '보내는 정보',
  'medicalAppointments.inferenceDisclosure.calendar':
    '향후 1년의 일정 제목과 시각',
  'medicalAppointments.inferenceDisclosure.records': '이번 요청의 기록과 대화',
  'medicalAppointments.inferenceDisclosure.calendarPurpose':
    '앞으로 같은 범위의 일정 분류에도 적용돼요.',
  'medicalAppointments.inferenceDisclosure.reviewHint':
    '아래에서 실제 전송 내용을 확인할 수 있어요.',
  'medicalAppointments.inferenceDisclosure.expand': '전송 내용 확인',
  'medicalAppointments.inferenceDisclosure.remember':
    '이 기능의 같은 종류 정보는 다시 묻지 않아요.',
  'medicalAppointments.inferenceDisclosure.oneTime': '이번 전송만 동의해요.',
  'medicalAppointments.inferenceDisclosure.changes':
    '계정, AI, 기능, 정보 종류 또는 허용 범위가 바뀌면 다시 확인해요.',
  'medicalAppointments.inferenceDisclosure.unavailable':
    '이번에 확인한 전송 내용에만 적용돼요. 다음 전송은 다시 확인해요.',
  'medicalAppointments.inferenceDisclosure.settingsHint':
    '동의 내역은 설정에서 지울 수 있어요.',
  'medicalAppointments.inferenceDisclosure.clear': '외부 전송 동의 내역 지우기',
  'medicalAppointments.inferenceDisclosure.clearConfirmationTitle':
    '외부 전송 동의 내역을 지울까요?',
  'medicalAppointments.inferenceDisclosure.clearConfirmationBody':
    '저장된 동의 내역을 지우고 진행 중인 자동 승인을 무효화해요. 진료 기록이나 다른 앱 자료는 삭제되지 않아요. 다음 외부 전송 전에 모델 설정에서 다시 동의해 주세요.',
  'medicalAppointments.inferenceDisclosure.clearConfirmAction':
    '동의 내역 지우기',
  'medicalAppointments.inferenceDisclosure.clearCancelAction': '취소',
  'medicalAppointments.inferenceDisclosure.clearing':
    '동의 내역을 지우고 있어요.',
  'medicalAppointments.inferenceDisclosure.cleared':
    '동의 내역을 지웠어요. 다음 외부 전송 전에 모델 설정에서 다시 동의해 주세요.',
  'medicalAppointments.inferenceDisclosure.clearFailed':
    '동의 내역을 지우지 못했어요. 자동 재사용은 중단했어요. 다시 시도해 주세요.',
  'medicalAppointments.inferenceDisclosure.title': '외부 전송 동의',
  'medicalAppointments.inferenceDisclosure.service': '서비스',
  'medicalAppointments.inferenceDisclosure.recipient': '받는 곳',
  'medicalAppointments.inferenceDisclosure.model': '모델',
  'medicalAppointments.inferenceDisclosure.privacyBoundary':
    '이 기능에서 안내한 종류와 범위의 정보 전송에 동의해요. 설정에서 언제든 지울 수 있어요.',
  'medicalAppointments.inferenceDisclosure.sentMessages': '전송할 대화',
  'medicalAppointments.inferenceDisclosure.role.system': '시스템 지침',
  'medicalAppointments.inferenceDisclosure.role.user': '사용자 내용',
  'medicalAppointments.inferenceDisclosure.role.assistant': '모델 대화',
  'medicalAppointments.inferenceDisclosure.role.tool': '도구 결과',
  'medicalAppointments.inferenceDisclosure.toolCalls': '도구 호출:',
  'medicalAppointments.inferenceDisclosure.tools': '사용 가능한 도구 정의',
  'medicalAppointments.inferenceDisclosure.responseFormat': '응답 형식',
  'medicalAppointments.inferenceDisclosure.settings': '생성 설정',
  'medicalAppointments.inferenceDisclosure.previewUnavailable':
    '[이 데이터를 안전하게 미리 볼 수 없습니다]',
  'medicalAppointments.inferenceDisclosure.attachmentUnavailable':
    '[{type} 첨부 내용을 이 화면에서 확인할 수 없습니다]',
  'medicalAppointments.inferenceDisclosure.blockedAttachment':
    '첨부 내용을 미리 볼 수 없어 전송을 허용할 수 없습니다.',
  'medicalAppointments.inferenceDisclosure.settingsAgree': '동의',
  'medicalAppointments.inferenceDisclosure.allow': '동의하고 전송',
  'medicalAppointments.inferenceDisclosure.cancel': '취소',
  'medicalAppointments.actions.loadCalendar': '선택한 AI로 분류',
  'medicalAppointments.actions.classify': '선택한 AI로 분류',
  'medicalAppointments.actions.chooseProvider': 'AI 선택',
  'medicalAppointments.actions.manual': '일정 직접 입력',
  'medicalAppointments.status.loading': '캘린더 일정을 불러오는 중입니다.',
  'medicalAppointments.status.classifying': '일정을 분류하고 있습니다.',
  'medicalAppointments.status.noCandidates': '불러온 일정이 없습니다.',
  'medicalAppointments.status.permissionUnavailable':
    '캘린더 읽기 권한이 필요해요. 설정에서 권한을 확인하거나 직접 일정을 입력할 수 있어요.',
  'medicalAppointments.status.calendarSyncing':
    '캘린더에서 일정을 확인하고 있어요.',
  'medicalAppointments.status.calendarSyncError':
    '캘린더 일정을 확인하지 못했어요. 설정에서 상태를 확인해 주세요.',
  'medicalAppointments.actions.calendarSettings': '캘린더 설정 열기',
  'medicalAppointments.actions.reloadCalendar': '캘린더 다시 불러오기',
  'medicalAppointments.status.providerUnavailable':
    '선택한 AI를 사용할 수 없어요. 다른 AI를 선택해 주세요.',
  // Provider lookup is asynchronous; classification waits for its resolved state.
  'medicalAppointments.status.providerResolving':
    '선택한 AI를 확인하고 있어요.',
  'medicalAppointments.status.noProvider':
    'AI를 분류에 사용하려면 선택한 제공자와 실행 정보가 필요합니다.',
  'medicalAppointments.status.emptyCoverage': '조회한 기간에 일정이 없어요.',
  'medicalAppointments.status.manualReview':
    '일부 일정을 분류하지 못했어요. 다시 시도하거나 직접 입력해 주세요.',
  'medicalAppointments.status.noMedical': '진료 일정으로 분류된 일정이 없어요.',
  'medicalAppointments.status.imported': '진료 일정 {count}건을 가져왔어요.',
  'medicalAppointments.status.unchanged':
    '이미 저장된 일정 {count}건은 변경하지 않았어요.',
  'medicalAppointments.status.preserved':
    '기존 상태를 유지한 일정 {count}건이 있어요.',
  'medicalAppointments.status.notClassified': '아직 분류하지 않았습니다.',
  'medicalAppointments.actions.save': '진료 일정으로 추가',
  'medicalAppointments.actions.saving': '저장 중입니다.',
  'medicalAppointments.status.saved': '일정을 저장했습니다.',
  'medicalAppointments.status.calendarChanged':
    '분류하는 동안 캘린더 일정이 바뀌었어요. 바뀐 일정이 반영되면 다시 분류해 주세요.',
  'medicalAppointments.status.calendarChangedReload':
    '분류하는 동안 캘린더 일정이 바뀌었어요. 캘린더 다시 불러오기를 누른 뒤 다시 분류해 주세요.',
  'medicalAppointments.status.calendarRecheckFailed':
    '캘린더 일정을 다시 확인하지 못했어요. 잠시 후 다시 분류해 주세요.',
  'medicalAppointments.status.stale':
    '일정이나 권한이 바뀌었습니다. 다시 불러온 뒤 확인해 주세요.',
  'medicalAppointments.status.saveError': '일정을 저장하지 못했습니다.',
  'medicalAppointments.resultNotice':
    '분류 결과는 참고용이며 진단이나 의료 조언이 아닙니다.',
  'medicalAppointments.uncertainty': '불확실성',
  'medicalAppointments.reason': '분류 근거',
  'medicalAppointments.unclassified': '미분류',
  'medicalAppointments.coverage':
    '불러온 일정 {returned}건 중 {classified}건을 분류했습니다.',
  'medicalAppointments.coverageComplete': '일정 {returned}건 · 분류 완료',
  'medicalAppointments.labels.medical': '진료 일정',
  'medicalAppointments.labels.nonMedical': '진료 일정 아님',
  'medicalAppointments.labels.uncertain': '불확실',
  'medicalAppointments.labels.low': '낮음',
  'medicalAppointments.labels.medium': '보통',
  'medicalAppointments.labels.high': '높음',
  'medicalAppointments.chooseClassifier': '진료 일정 분류에 사용할 AI 선택',
} as const;
