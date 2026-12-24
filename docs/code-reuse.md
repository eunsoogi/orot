# 코드 재사용과 공통 모듈

이 문서는 같은 코드를 두 번 쓰지 않기 위한 규칙, 공통 코드를 두는 위치, 새 코드를 쓰기 전의 확인 절차, 자동 검사를 정합니다. 검사 도구의 설치와 실행은 [코드 품질 검사](code-quality.md)를 따릅니다.

## 1. 언제 공통으로 옮기나

- 같은 **지식**이 두 번째로 필요해지면 복사하지 않고 공통 코드로 옮깁니다. 지식은 다음을 말합니다: 업무 규칙과 한도, 날짜·시간·단위의 표기, 저장소 질의와 행 변환, 네이티브 모듈 호출과 그 오류 처리, 동의·권한 판정, 디자인 값(색·간격·글자 크기·모서리), 사용자에게 보이는 문구.
- **모양만** 비슷한 코드(화면 배치, 비슷한 순서의 호출)는 두 번째까지 둘 수 있고, 세 번째에 공통으로 옮깁니다. 두 코드가 앞으로 따로 바뀔 이유가 있으면 묶지 않습니다.
- 공통 코드에 호출하는 쪽마다 다른 분기(`if (kind === ...)`)나 선택 인자가 계속 늘면 잘못 묶은 것입니다. 다시 나누고 PR에 이유를 적습니다.
- 250줄 제한([Source line policy](development.md#source-line-policy))을 맞추려고 파일을 나눌 때, 도우미 함수나 타입을 조각마다 복사하지 않습니다. 함께 쓰는 부분을 별도 파일로 빼서 가져옵니다.
- 일부러 남기는 중복은 6절의 방법으로 표시하고 이유를 적습니다.

## 2. 공통 코드를 두는 위치

가장 좁은 공통 소유자에 둡니다. 한 기능 폴더 안에서만 쓰면 그 폴더에, 두 기능 이상이 쓰면 아래 앱 공통 위치에, 앱과 패키지가 함께 쓰거나 React Native에 의존하지 않는 규칙이면 `packages/*`에 둡니다.

| 종류                                 | 위치                                                                                                                | 예                                                                                                                                                                                                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 화면 기본 컴포넌트                   | `apps/mobile/src/layout/`                                                                                           | `AppText`, `AppButton`, `PillTextInput`, `PillTextInputShell`, `PillTextEditingInput`, `ReportActionButton`, `AppSymbol`, `AppProgress`, `PageHeading`, `SafeAreaLayout`, `PulsingSkeleton`, `FullScreenPhotoViewer`, `MaterialLibrarySwipeRow`, `SwipeActionIconTiles`          |
| 자료 목록의 스와이프                 | `apps/mobile/src/layout/MaterialLibrarySwipeRow.tsx`, `SwipeActionIconTiles.tsx`                                    | 녹음과 기억은 `materialShareDeleteActions`로 공유·삭제 아이콘을 함께 구성합니다. 화면마다 접근성 이름과 실행 조건을 유지하고, 삭제만 가능하거나 iOS가 아이콘을 그리지 못하면 문구를 표시합니다.                                                                                  |
| 디자인 값                            | `apps/mobile/src/layout/app*.ts`, `apps/mobile/src/layout/iconSizing.ts`                                            | `appColors`, `appSpacing`, `appRadii`, `appTypography`, `COMPACT_APP_SYMBOL_POINT_SIZE`                                                                                                                                                                                          |
| 확인 대화상자                        | `apps/mobile/src/ui/confirmDialog.ts`                                                                               | `confirmDialog`, `presentConfirmation`                                                                                                                                                                                                                                           |
| 차트와 파형                          | `apps/mobile/src/ui/`                                                                                               | `ui/charts`, `AudioLevelWaveform`                                                                                                                                                                                                                                                |
| 내비게이션, 화면 동작 버튼, Duo 배치 | `apps/mobile/src/navigation/`                                                                                       | `useNavigationRouteActions`, `useNavigationActionPlacement`, `NavigationModal`, `NavigationRouteScrollView`, `MeasuredRouteScrollView`, `useNavigationEdgeVerticalScroll`, `NavigationEdgeMenuScrollView`                                                                        |
| 날짜 선택                            | `apps/mobile/src/dateSelection/`                                                                                    | `DateSelectionSheet`                                                                                                                                                                                                                                                             |
| 사용자에게 보이는 문구와 날짜 표기   | `apps/mobile/src/i18n/`                                                                                             | 기능별 문구 파일, `formatDate`, `formatTime`, `formatDateTime`, 계산용 `civilTime.ts`                                                                                                                                                                                            |
| 날짜 키                              | `packages/domain/src/localDate.ts`                                                                                  | `deviceLocalDateKey`, `dateKeyAtStoredOffset`, `normalizedCalendarDateKey`, `calendarDateKeyFromFormattedParts`                                                                                                                                                                  |
| 앱의 암호화 저장소 접근              | `apps/mobile/src/storage/`                                                                                          | `secureDatabase`와 기능별 저장소, 저장 기록을 돌려준 읽기를 알리는 `observeStoredRecordsRead`                                                                                                                                                                                    |
| 모든 데이터 지우기                   | `apps/mobile/src/localDataClear/`, `apps/mobile/src/memory/removeAllLocalDataWithMemory.ts`                         | 진행 중 거절은 `trackLocalActivity`나 `duringLocalActivity`로 등록합니다. 새 표는 자동으로 비워지고, 설정 표만 `packages/storage/src/localDataSweep.ts`에 적습니다.                                                                                                              |
| 저장소 계약과 마이그레이션           | `packages/storage/`                                                                                                 |                                                                                                                                                                                                                                                                                  |
| 건강 기록 계약과 검증                | `packages/domain/`                                                                                                  | Zod 스키마                                                                                                                                                                                                                                                                       |
| 앱의 실제 전경 상태와 전환           | `apps/mobile/src/appEntry/appForeground.ts`                                                                         | `useAppRuntimeActive`는 첫 화면 준비를 위한 별도 시작 제어 신호입니다.                                                                                                                                                                                                           |
| 건강 앱 동기화 진행과 화면 대기 한도 | `apps/mobile/src/healthkit/syncProgress.ts`, `apps/mobile/src/healthkit/useHealthKitSyncProgress.ts`                | `subscribeHealthKitSyncProgress`, `useHealthKitSyncProgress`, `HEALTHKIT_SYNC_SCREEN_WAIT_MS`                                                                                                                                                                                    |
| 캘린더 동기화 공유 컨트롤러          | `apps/mobile/src/calendar/sharedCalendarAutoSync.ts`                                                                | `getSharedCalendarAutoSyncController`, `acquireSharedCalendarAutoSync`, `requestSharedCalendarAccessAndSync`, `syncSharedCalendarOnly`                                                                                                                                           |
| 분석과 대화의 텍스트 비용 추정       | `packages/agent-runtime/src/multiAgent/analysisContextBudget.ts`                                                    | `estimatedTextTokens`, `estimatedMessagesTokens`                                                                                                                                                                                                                                 |
| 모델 실행과 제공자                   | `packages/model-runtime/`, `packages/provider-*/`, `apps/mobile/src/providers/`                                     | 사진은 `captureDirectPhotoGroup`과 `isBoundedInlineJPEG`로 검증하고 `@orot/agent-runtime`의 `runImageAnalysisWorkflow`와 `ImageInputChatModel`로 보냅니다.                                                                                                                       |
| 저장된 모델·계정과 음성 전송         | `apps/mobile/src/providers/selection/`                                                                              | `resolveSelectedAiProvider`로 저장된 선택을 확인하고, `subscribeSelectionOwnerChanges`로 선택과 계정 변경을 구독합니다. Live는 `bindLiveVoiceTransport`로 전송과 인증 정보 조회를 함께 연결합니다.                                                                               |
| 분석 문맥과 일일 요약                | `packages/agent-runtime/src/`의 `multiAgent/analysisContextBudget.ts`, `multiAgent/workflow.ts`                     | `analysisContextWindow`와 `fitsAnalysisContext`로 네이티브 문맥 구성을 계획하고, 실제 전송은 선택한 모델의 명시된 한도만 사용합니다. 일일 요약도 `runMultiAgentWorkflow`로 분석·도구 실행·검증을 공유하며 원자적 저장은 검증된 최종 응답의 실제 권한 안에서 호출부가 처리합니다. |
| 보고서 뒤에 이어지는 요약            | `apps/mobile/src/carriedSummary/`, `apps/mobile/src/storage/carriedSummary*.ts`                                     | 보고서를 저장한 곳은 저장이 끝난 뒤 `carriedReportSaved`만 부릅니다. 새 재료 종류를 더하면 `savedReports.ts`의 읽기와 `carriedSummarySchema.ts`의 삭제 트리거를 함께 고칩니다. 본문은 고정 크기 행을 제자리에서 덮어써 지웁니다.                                                 |
| 캘린더 분류 계약                     | `packages/domain/src/calendarClassification.ts`                                                                     | 분류 값과 요청 문구는 도메인이 소유하고, 각 제공자는 기존 전송 형식만 맞춥니다.                                                                                                                                                                                                  |
| 네이티브 모듈의 TypeScript 래퍼      | 그 모듈을 소유한 기능 폴더의 래퍼 파일 하나                                                                         | `ragConversation/conversationExecutionNativeModule.ts`, `providers/diagnostics.ts`                                                                                                                                                                                               |
| iOS 네이티브 공통 코드               | `apps/mobile/ios/OrotMobile/` 안의 공통 파일. 파일 이름 규칙은 네이티브 정리 이슈에서 정하고 이 표에 적습니다.      | `PopoverSourceRegion.swift`의 `WindowPresentationAnchor.strictlyVisibleView`는 공유를 요청한 뷰가 한 곳에만 있는지 확인합니다. 자료별 권한과 전달 검사는 각 기능에서 맡습니다.                                                                                                   |
| 화면 위쪽 버튼의 자리                | `apps/mobile/src/layout/floatingTopActionGeometry.ts`, `apps/mobile/ios/Navigation/FloatingTopActionGeometry.swift` | React 화면은 `useNavigationRouteActions`나 `FloatingTopActionHost`에 버튼을 넘기고, UIKit 화면은 Swift 쪽 규칙에서 자리를 받습니다. 두 값이 다르면 `topActionNativeGeometry.test.ts`가, 화면이 위쪽 버튼을 직접 그리면 `topActionOwnership.test.ts`가 실패합니다.                |
| 보호된 원본 조회와 공유창            | `apps/mobile/ios/OrotMobile/CanonicalRead.h`, `WindowPresentationAnchor.swift`                                      | 기존 기본 연결에서 고정된 질의를 실행합니다. 공유창은 선택한 행의 창에 연결하고 각 기능이 원본의 유효성을 확인합니다.                                                                                                                                                            |
| 앱 전체 테스트 지원                  | `apps/mobile/test-support/`                                                                                         | `withMigratedDatabase`, `withReopenableDatabase`, `installNativeModule`, `mockMeasureInWindow`, `deferred`, 모듈별 대역                                                                                                                                                          |
| 한 기능의 테스트 지원                | `apps/mobile/src/<기능>/testSupport/`                                                                               | 해당 기능의 합성 데이터, 화면 상태와 저장소를 준비하는 도우미, 해당 기능에만 필요한 모듈 대역                                                                                                                                                                                    |
| iOS 테스트 지원                      | `apps/mobile/ios/OrotTestSupport/`                                                                                  |                                                                                                                                                                                                                                                                                  |
| CI와 품질 스크립트                   | `scripts/ci/`, `scripts/quality/`                                                                                   | main 실행 기록 조회는 `scripts/ci/main-run-history.mjs`                                                                                                                                                                                                                          |

| 화면 구현 내부 공통 코드 (#3275)                            | 위치                                                                                                                                                                                  |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A2UI 작업의 동일한 프레임과 단일 화면 표현                  | `apps/mobile/src/ragConversation/conversationA2UIFrameDescription.ts`, `conversationA2UISingleSurface.ts`                                                                             |
| 접이식 화면의 측정과 기록 추가 액션 표시                    | `apps/mobile/src/layout/adaptiveColumnsPresentation.ts`, `RecordsEntryActionContent.tsx`                                                                                              |
| 두 열 카드의 높이 측정과 빈 공간 없는 배치                  | `apps/mobile/src/layout/useMeasuredTileHeights.ts`, `packTwoColumnTiles.ts`                                                                                                           |
| 한눈에와 최근 달라진 점 상세의 여백·배경 및 변화량 강조     | `apps/mobile/src/routes/overview/useOverviewPageStyle.ts`, `OverviewChangeSentence.tsx`                                                                                               |
| RAG 근거 적격성·스트림 콜백 필터                            | `packages/rag/src/hybridRetriever/eligibility.ts` (`@orot/rag` 재수출: `eligibleHybridChunks`, `callerStreamHandlers`)                                                                |
| 지연 비동기 스트림 즉시 시작 래퍼                           | `packages/model-runtime/src/asyncIterable.ts` (`@orot/model-runtime` 재수출: `beginAsyncIterable`)                                                                                    |
| iOS 테스트 입력 관측 윈도우 공통 기반                       | `apps/mobile/ios/OrotMobile/EncounterInputObservationWindow.swift` (`InputObservationWindow`)                                                                                         |
| iOS UI 테스트의 합성 준비 실패 대기                         | `apps/mobile/ios/OrotUITests/FixtureSetupUITestConditions.swift` (`FixtureSetupUITestConditions`)                                                                                     | 준비 중이면 계속 기다리고, 합성 준비 화면이 실패를 표시하면 관찰한 문구를 남기고 바로 끝냅니다.                       |
| iOS UI 테스트의 접근성 읽기 순서 확인                       | `apps/mobile/ios/OrotUITests/AccessibilityReadingOrder.swift` (`AccessibilityReadingOrder`)                                                                                           | 접근성 트리를 깊이 우선으로 읽습니다. `allElementsBoundByIndex`는 얕은 요소부터 돌려주므로 순서 확인에 쓰지 않습니다. |
| iOS UI 테스트의 드래그 시작점 선택                          | `apps/mobile/ios/OrotUITests/FormDragStart.swift` (`FormDragStart`)                                                                                                                   | 화면 구조에서 떠 있는 비서와 누를 수 있는 요소 밖의 시작점을 찾습니다. 좌표를 고정하지 않습니다.                      |
| 저장 건강 요약 분석 투영                                    | `apps/mobile/src/diseaseHypotheses/savedSummaries.ts` (`projectSavedSymptomSummaryAnalysis`)                                                                                          |
| 유지 화면 접근 카운터·생명주기 구독                         | `apps/mobile/src/navigation/retainedAccessState.ts` (`useRetainedAccessState`, `subscribeRetainedAccessLifecycle`)                                                                    |
| 진료 일정 저장소 변경 후크 래퍼                             | `apps/mobile/src/appointments/wrapAppointmentMutations.ts` (`wrapAppointmentMutations`)                                                                                               |
| 대화 미리보기 본문 검증·아티팩트 출처 검증                  | `apps/mobile/src/storage/conversationPreviewRead.ts`, `apps/mobile/src/storage/artifactSourceValidation.ts`                                                                           |
| HealthKit 레코드 동기화 보조·권한 옵션                      | `apps/mobile/src/healthkit/syncRecordSupport.ts` (`healthKitDeviceMetadata`, `preserveIngestedAt`, `HealthKitSampleChangeAuthorizationOptions`)                                       |
| 설정 동기화 카드 스타일·음성 이벤트 구독·리마인더 너비 측정 | `apps/mobile/src/routes/settingsSyncCardStyles.ts`, `apps/mobile/src/voiceConversation/voiceNativeEvents.ts`, `apps/mobile/src/appointmentReminders/AppointmentReminderActionRow.tsx` |
| iOS 보호 파일 디렉터리·단계 삭제 수명주기                   | `apps/mobile/ios/OrotMobile/ProtectedFileDirectory.swift` (`ProtectedFileDirectory`), `apps/mobile/ios/OrotMobile/StagedProtectedFiles.swift` (`StagedProtectedFiles`)                |

- AppState 구독은 공용 모듈을 쓰되 네이티브 리스너를 합치지 않습니다. 기존 직접 구독과 등록 순서, 진행 중인 전환 이벤트의 전달 규칙을 그대로 유지합니다.
- 새 테스트 지원 파일은 위 두 곳(`apps/mobile/test-support/`, `src/<기능>/testSupport/`)에만 만듭니다. `test-helpers/`, `testFixtures/`, `__fixtures__/`, `testing/` 폴더나 제품 코드 옆의 `*TestSupport.*` 파일은 새로 만들지 않습니다. 한 기능 안에서만 쓰는 시나리오와 합성 데이터는 해당 기능의 `testSupport/`에 둡니다.
- 기본 SQLite 테스트는 `withMigratedDatabase`를 씁니다. 실제 큐나 별도 드라이버를 검증할 때는 그 연결을 `withMigratedConnection`에 넘겨 기존 스케줄러를 유지합니다. 두 도우미는 콜백이 끝나거나 실패하면 연결을 닫으므로 모든 비동기 작업을 콜백 안에서 기다립니다. 같은 파일을 닫았다가 다시 열어야 하는 테스트는 `withReopenableDatabase`를 씁니다. 별도 코드가 연결을 소유하는 경우에만 `prepareBorrowedDatabase`를 쓰고, 그 코드가 연결을 닫습니다.
- 네이티브 대역은 `installNativeModule`의 복구 함수를 `finally`에서 호출합니다. 테스트마다 여러 번 교체하는 모듈은 파일 상단에서 `mockNativeModulePerTest`로 등록합니다. 모듈별 팩토리는 호출마다 새 대역을 만듭니다. 일부 테스트에서만 필요한 모의 모듈은 해당 파일에서 선택하고 `setupFilesAfterEnv`에는 거의 모든 테스트가 함께 쓰는 설정만 둡니다.
- 세로 스크롤을 직접 소유하는 화면은 스크롤 막대를 레일·오른쪽 safe area 바깥 끝에 둡니다. 내비게이션 셸 안이면 `NavigationRouteScrollView`, `MeasuredRouteScrollView`, `useNavigationEdgeVerticalScroll`을, 셸 밖 단독·전체 화면이면 `SafeAreaLayout`의 `outerScrollIndicator`를 씁니다. 새 스크롤 래퍼를 만들지 않습니다. 계약은 [하단 가장자리 배치](bottom-edge-layout.md#shared-contract)에 있습니다.
- 이 표에 맞는 자리가 없으면 새 공통 위치를 만들기 전에 이 문서를 같은 PR에서 고칩니다. 공통 코드를 새로 더하는 PR도 이 표를 함께 고칩니다.

화면 날짜·시각은 `i18n`의 포맷터를 사용합니다. 식단 저장 오프셋, 기기 현지 날짜, 명시적 달력 값은 `localDate.ts`의 서로 다른 함수를 사용합니다.

- 캘린더와 일정 입력의 시간대 탐색·DST 왕복, 건강 기록 집계의 날짜 경계 계산, 저장된 보고서의 시간대 검증은 표시 포맷이 아닙니다. 계산은 각 경계에 남기고 사용자 표시 특성에 맞춰 변경하지 않습니다. 포맷터 생성과 기기 시간대 조회만 인자를 그대로 넘기는 `i18n/civilTime.ts`를 거칩니다.
- 리마인더와 건강 구간의 IANA 날짜 추출, 같은 시각을 비교하는 수치, 녹음 경과 시간, 사진 저장 오프셋은 기기 날짜와 의미가 다릅니다. 임의로 기기 기본 시간대를 적용하지 않습니다.

### 앱 네이티브 모듈 이전 경계 (#3272)

`native/requireNativeModule.ts`는 조회만 공통화합니다. 모듈이 없을 때 선택형은 `undefined`를 반환하고 필수형은 모듈 이름을 가진 `MissingNativeModuleError`를 던집니다. 지연 로딩 오류는 숨기지 않습니다. 기존 화면에 보이는 에러와 코드, 권한 확인, 준비 여부, 이벤트 구독은 아래 기능 소유자가 유지합니다. 테스트는 기존 Jest `NativeModules` 모의를 사용합니다.

| 모듈 또는 묶음                                                                                                                                      | 현재 래퍼 또는 소유 위치                                                                                                                                                                                                       | 이전할 때의 경계                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `OrotAppMetadata`, `RouteRefreshFeedbackModule`                                                                                                     | `native/appMetadata.ts`, `layout/acceptedGestureFeedback.ts`                                                                                                                                                                   | 읽기 전용 버전 정보와 선택적 피드백. 브리지가 없어도 기존 화면과 동작 유지.                                                    |
| `OrotSavedMemoryShare`                                                                                                                              | `memory/savedMemoryShareNative.ts`                                                                                                                                                                                             | 원본과 현재 행을 확인한 기억만 공유합니다. 연결할 수 없으면 공유를 숨깁니다.                                                   |
| `OrotConversationMaterialShare`                                                                                                                     | `generatedReports/conversationShareNative.ts`                                                                                                                                                                                  | 저장된 행으로 고른 대화 자료만 공유합니다. 연결할 수 없으면 공유하지 않습니다.                                                 |
| `RecentRecordFocusModule`                                                                                                                           | `routes/recentRecordNativeFocus.ts`                                                                                                                                                                                            | 화면 안의 순번만 읽습니다. 기록 식별자를 넘기거나 초점을 옮기지 않습니다.                                                      |
| `HttpEventStreamModule`                                                                                                                             | `providers/apiKey/nativeApiHttpStream.ts`                                                                                                                                                                                      | 전송과 취소는 이 파일이 맡습니다. `providers/openAiResponses/openAiResponsesMenuAdapter.ts`는 모듈이 있는지만 따로 확인합니다. |
| `NutritionReferenceLocationModule`                                                                                                                  | `nutritionReference/openBundledNutritionReference.ts`                                                                                                                                                                          | 앱에 포함된 참조 위치만. 기존 오류와 캐시 재시도 유지.                                                                         |
| `DailyReminderModule`, `AppointmentReminderModule`, `ReplyNotificationModule`                                                                       | `dailyReminders/nativeDailyReminder.ts`, `appointmentReminders/nativeReminderBridge.ts`, `replyNotifications/nativeReplyNotifications.ts`                                                                                      | 예약과 OS 권한, 알림 등록, emitter 생성 시점을 바꾸지 않음.                                                                    |
| `RootURLModule`                                                                                                                                     | `appEntry/rootURLBridge.ts`                                                                                                                                                                                                    | 기존 시작 링크 인계·이벤트 처리와 실패 경로 유지.                                                                              |
| `EventKitCalendarModule`, `CalendarDecisionsTransport`, `HealthKitModule`                                                                           | `calendar/calendarNativeModule.ts`, `providers/calendarDecisions/calendarDecisionsAdapter.ts`, `healthkit/healthKitNativeModule.ts`                                                                                            | 권한 종류, 선택 모델·전송 정책, 건강 데이터 보호 확인이 걸린 경로는 별도 검증.                                                 |
| `RecordingModule`, `SpeechTranscriptionModule`, `OrotAppleTranscriptPages`                                                                          | `recording/recordingNativeModule.ts`, `transcription/nativeBridge.ts`, `encounterReview/appleTranscriptNative.ts`                                                                                                              | 녹음/페이지 소유권, 에러 코드, 읽기 범위가 걸린 경로는 그대로 유지.                                                            |
| `MealPhotoModule`, `MealMenuRecognitionPhotoModule`, `MedicalDocumentImportModule`, `ConversationStoredPhotoModule`, `ConversationFilePickerModule` | `diet/mealPhotoNative.ts`, `diet/mealMenuRecognitionPhotos.ts`, `medicalDocuments/medicalDocumentNativeBridge.ts`, `ragConversation/conversationStoredPhotoNativeModule.ts`, `ragConversation/conversationFileNativeModule.ts` | 원본 접근, 삭제 승인, 보관 및 가져오기 계약은 별도 검증.                                                                       |
| `ConversationExecutionModule`, `OrotConsentFingerprint`, `OrotEncounterInputObservation`, `OrotSelectedEncounterPageOwner`                          | `ragConversation/conversationExecutionNativeModule.ts`, `agent/execution/consentFingerprint.ts`, `encounterReview/useInputObservation.ts`, `encounterReview/chatGPTPlanNativePageOwner.ts`                                     | 기존 보호 데이터와 실행 소유권 증명은 그대로 유지.                                                                             |
| `BackupMigrationModule`, `ICloudBackupModule`                                                                                                       | `backup/nativeBackupMigration.ts`, `backup/iCloudBackupNativeModule.ts`                                                                                                                                                        | 저장소 가용성, 복구 오류, 보호 데이터 경계는 그대로 유지.                                                                      |
| `VoiceConversationModule`, `VoiceRealtimeModule`                                                                                                    | `voiceConversation/nativeVoiceConversation.ts`, `voiceConversation/voiceRealtimeModule.ts`                                                                                                                                     | iOS에서만 지연 조회하며, 음성 가용성 검사와 기존 이벤트 구독을 유지.                                                           |
| `AppleFoundationModelsModule`, `OpenAIProviderModule`, `LocalE5EmbeddingModule`                                                                     | `providers/apple/nativeBridge.ts`, `providers/openai.ts`, `rag/localE5NativeBackend.ts`                                                                                                                                        | 모델 가용성, 권한, 전송과 기존 실패 매핑은 별도 검증. MedGemma는 제외.                                                         |
| `OrotProviderDiagnostics`, `SettingsManager`                                                                                                        | `providers/diagnostics.ts` 등 #3266 기존 경로, `native/settingsManagerModule.ts`                                                                                                                                               | 진단 옵트인과 값 검증을 변경하지 않음.                                                                                         |

## 3. 새 코드를 쓰기 전에 확인하기

1. 2절의 표에서 해당 종류의 위치를 먼저 봅니다.
2. 만들려는 것의 이름과 동작으로 찾습니다. 예:

   ```sh
   rg -n "formatMealTimestamp|format.*Timestamp" apps/mobile/src packages
   rg -n "NativeModules\.RecordingModule" apps/mobile/src
   rg -n "UIActivityViewController" apps/mobile/ios
   ```

3. 맞는 것이 있으면 그대로 씁니다. 조금 모자라면 복사하지 않고 그 공통 코드를 넓힙니다(호출하는 쪽의 테스트를 함께 돌립니다).
4. 없고 1절의 기준에 해당하면, 기능 코드와 같은 PR에서 공통 코드와 그 테스트를 먼저 만듭니다.
5. 찾은 결과를 PR 본문의 `Reuse check`에 적습니다(4절).

## 4. PR에서 확인할 것

작성자는 PR 본문에 `Reuse check` 항목을 둡니다. 리뷰어는 이 항목과 변경 내용이 맞는지 봅니다.

- 무엇으로 찾았는지(검색어 또는 살펴본 위치).
- 다시 쓴 공통 코드, 넓힌 공통 코드, 새로 만든 공통 코드와 그 위치.
- 일부러 남긴 중복과 이유. 없으면 "None".

리뷰어가 보는 항목:

- 새 파일이 기존 파일과 같은 역할을 하지 않는가.
- 새 `NativeModules.<이름>` 접근이 래퍼 파일 밖에 없는가.
- 새 `StyleSheet`, 색·간격 값이 디자인 값과 기존 컴포넌트로 표현되는가.
- 새 테스트가 같은 모듈의 모의 객체나 픽스처를 다시 만들지 않는가.
- 줄 수를 맞추려고 나눈 파일들에 같은 도우미가 복사돼 있지 않은가.
- 공통 코드를 넓혔다면 기존 호출처의 동작이 바뀌지 않았는가(테스트 근거).

## 5. 종류별 규칙

- **화면**: 글자, 버튼, 기호, 진행 표시는 `layout/`의 기본 컴포넌트를 씁니다. 같은 모양의 행·카드·빈 상태·오류 상태가 두 화면에 필요하면 컴포넌트로 뺍니다. 스타일 값은 디자인 값만 씁니다.
- **훅과 상태**: 불러오기·다시 시도·취소처럼 같은 흐름의 훅을 기능마다 새로 쓰지 않습니다. 화면 동작 버튼과 Duo 배치는 `navigation/`의 훅만 씁니다. 앱이 전면으로 돌아오거나 배경으로 가는 것은 공통 전면 상태 훅으로만 알아냅니다(`AppState`를 직접 구독하지 않습니다). 화면에서는 `appEntry/appForeground.ts`의 `useAppForeground` 또는 `useAppForegroundTransitions`를 사용하고, React 바깥에서는 `subscribeToAppStateChanges`를 사용합니다. `appEntry/AppRuntimeActivation.ts`의 `useAppRuntimeActive`는 시작 뒤 첫 한눈에 화면이 자리 잡았는지를 알리는 값이므로 전면 상태 확인에 쓰지 않습니다. 시작 뒤 대기가 필요한 작업에만 씁니다.
- **확인 대화상자**: 확인·취소를 묻는 대화상자는 공통 확인 함수로 띄웁니다. `Alert.alert`를 `Promise`로 감싸는 코드를 새로 쓰지 않습니다. `ui/confirmDialog.ts`의 `confirmDialog`를 쓰고, 누른 순간 동기로 실행해야 하면 `presentConfirmation`을 씁니다. 버튼이 세 개 이상인 선택 대화상자는 확인·취소 함수로 바꾸지 않습니다.
- **표기**: 날짜·시간·수량·단위의 표기 함수는 한 곳에만 둡니다. 화면, 내보내기, 알림, AI에 보내는 글이 같은 함수를 씁니다. 날짜·시각 표기는 `i18n`의 공통 포맷터를 사용합니다. 기존 로캘과 옵션을 그대로 전달해야 할 때는 `i18n/dateDisplay.ts`의 공통 포맷터를 사용합니다. `YYYY-MM-DD` 날짜 키는 `packages/domain/src/localDate.ts`의 `deviceLocalDateKey`, `dateKeyAtStoredOffset`, `normalizedCalendarDateKey` 가운데 기준이 맞는 함수를 사용합니다. `routes/RecordsRecentTimeline.ts`의 패딩 없는 날짜 문자열은 같은 날의 기록을 묶는 내부 식별자이며, 표기나 저장에 쓰는 날짜 키가 아닙니다.
- **저장소**: 같은 표의 행 변환과 질의는 그 표를 소유한 저장소 파일에만 둡니다. 화면이나 훅에서 SQL을 직접 쓰지 않습니다.
- **네이티브**: 모듈마다 래퍼 파일 하나만 `NativeModules.<이름>`에 접근하고, 타입·없는 경우의 처리·오류 변환을 그 파일이 맡습니다. Swift 쪽의 파일 내보내기, 임시 파일 정리, 권한 요청, 오류를 JavaScript로 넘기는 코드는 모듈마다 다시 쓰지 않고 공통 코드로 씁니다.
- **테스트**: 테스트마다 준비·실행·확인 순서를 유지하되 긴 본문을 복사하지 않습니다. 같은 모듈의 모의 객체, 같은 모양의 픽스처, 같은 테스트 제공자는 2절의 테스트 지원 위치에서만 만듭니다. 여러 테스트가 같은 모듈을 모의하면 공통 모의 파일을 만들고 `jest.mock('<모듈>', () => require('<공통 모의 파일>'))`처럼 가져옵니다.
- **스크립트와 설정**: 패키지별 `jest.config.js`, `tsconfig.json`처럼 같은 내용의 설정은 공통 기본값을 가져와 다른 점만 적습니다. CI 스크립트의 인자 읽기, 파일 쓰기, 결과 기록은 공통 모듈을 씁니다.

## 6. 일부러 남기는 중복

- 허용하는 경우: 예전 형식을 읽는 마이그레이션과 그 검증 픽스처, 두 플랫폼이나 두 제공자가 일부러 독립인 구현, 생성된 코드, 테스트가 제품 코드와 독립으로 기대값을 들고 있어야 하는 경우.
- 예외가 필요한 코드만 `/* jscpd:ignore-start */`와 `/* jscpd:ignore-end */`로 감쌉니다. 각 표시는 한 줄에 따로 쓰고 시작 표시 바로 윗줄에 `// Intentional duplicate: <이유>`를 적습니다. 두 표시 모두 `//` 한 줄 주석으로도 쓸 수 있습니다.
- 이유가 비거나 시작 표시와 떨어져 있으면 실패합니다. 빈 블록, 중첩, 짝이 없는 표시, 코드 옆에 붙인 표시도 실패합니다. 표시는 해당 블록에만 적용되며 앞뒤 코드는 따로 검사합니다.

### GitHub Actions 워크플로 헤더

다음 선언만 의도적으로 각각의 워크플로에 둡니다. [GitHub Actions의 재사용 규칙](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations)에 따라 YAML 앵커는 같은 문서 안에서만 사용할 수 있고, 복합 액션은 이미 시작된 작업의 단계만 공유합니다. 재사용 워크플로는 작업 전체를 호출하며 호출자의 워크플로 수준 `env`를 상속하지 않습니다.

| 해당 파일(`.github/workflows/`)                                                                                                    | 유지하는 선언                                   | 이유                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code-quality.yml`, `unit-test.yml`, `policy-check.yml`                                                                            | `on`, `permissions`, `concurrency`, `env`       | 각 워크플로가 PR·main push·수동 실행을 직접 소유합니다. 호출 작업으로 감싸지 않아 기존 필수 검사 이름과 워크플로별 취소 그룹을 그대로 유지합니다.                         |
| `ios-recording-tests.yml`, `ios-question-tests.yml`, `ios-navigation-tests.yml`, `ios-calendar-tests.yml`, `ios-release-tests.yml` | `on.workflow_call.inputs`, `permissions`, `env` | 각각 호출 가능한 워크플로가 검증된 산출물과 cohort 입력, 실행 권한과 고정 도구 환경을 직접 선언합니다. 호스트 준비, cohort 실행, 진단은 이미 같은 복합 액션을 사용합니다. |

이 범위는 중복 검사 설정이 추가될 때 위 파일의 지정된 헤더 키만 검토할 근거입니다. 워크플로 파일 전체나 `jobs`, 단계, 결과 검증에는 제외를 적용하지 않습니다.

## 7. 자동 검사

`Code Quality`의 `duplication / Duplication report`는 `pnpm-lock.yaml`에 고정된 `jscpd`로 복사한 코드를 찾습니다. 필수 검사 목록은 품질 14개를 포함해 총 18개입니다. 실제 보호 설정은 머지 시점에 [코드 품질 검사](code-quality.md#제품-코드와-테스트-중복-검사)와 대조합니다.

- **판정 기준**은 두 파일 모두에 적용합니다. 시작과 끝을 포함해 각각 8줄 이상이고 공백을 제외한 토큰이 70개 이상인 제품 코드 복사를 막습니다. 앱 공통 `apps/mobile/test-support/`나 기능별 `apps/mobile/src/**/testSupport/`의 도우미가 한쪽에라도 있으면 상대가 테스트여도 같은 기준을 씁니다.
- **테스트 본문**은 `apps/mobile/src/`와 `packages/`의 TypeScript·TSX 테스트를 검사합니다. 지원 파일 없이 테스트가 포함된 쌍은 제품 코드와 비교할 때도 30줄·70토큰부터 검사합니다. 구조만 비슷한 구현은 별도 ESLint 규칙의 대상입니다.
- **변경 파일만 판정하려면** `node scripts/ci/check-duplication.mjs --base <commit>`을 실행합니다. 새 파일, 수정한 파일, 이름이 바뀐 파일과 아직 Git에 추가하지 않은 로컬 파일을 포함합니다. `--all`은 변경 여부와 관계없이 모든 쌍을 확인합니다.
- **도입 시점**에 두 파일이 모두 기준 커밋과 같은 쌍만 [공용 허용 목록](duplication-baseline.md)에 넣습니다. 전체 보고서의 `duplicates` 배열을 [검사 코드](../scripts/ci/duplication-policy.mjs)의 `baselineRows`에 넘기면 최초 목록을 재현할 수 있습니다. 보고서는 커밋하지 않습니다. 이후에는 항목을 삭제하거나 허용 범위를 줄일 수만 있습니다.
- **제품끼리 또는 지원 파일이 포함된 쌍**은 정렬한 두 경로와 토큰 종류·값의 SHA-256 지문으로 식별합니다. 행이 이동해도 같은 쌍으로 봅니다. 내용을 바꾸거나 같은 복사본을 하나 더 넣으면 실패합니다.
- **지원 파일이 없는 테스트 쌍**은 같은 두 경로에 한해 내용을 바꿀 수 있습니다. 예를 들어 `test:2:64:66`은 두 파일 사이에 중복이 두 곳이고, 앞 파일은 합계 64줄, 뒤 파일은 합계 66줄이라는 뜻입니다. 세 수 중 하나라도 늘면 실패합니다. 다른 파일에서 줄인 양을 가져다 쓸 수 없으며 테스트 전체 줄 수 제한은 없습니다.
- **기준 구현을 보존할 때**는 기존 허용 항목을 유지하거나 6절의 `Intentional duplicate:` 사유를 시작 표식 바로 위에 적습니다. 사유나 짝이 없는 표식은 짧은 파일에서도 실패합니다.
- **제외 범위**는 [설정](../.jscpd.json)의 `ignore`와 `productIgnore`에 두고 각 사유를 `ignoreReasons`에 적습니다. 외부 의존성과 생성·빌드 결과는 원본에서 관리합니다. 네이티브 테스트 지원과 `apps/mobile/e2e/`는 기기 전용 설정과 조작을 반복합니다. `productIgnore`는 검사 대상 테스트와 도우미에는 적용하지 않으므로 이름에 픽스처가 들어간 지원 파일도 검사합니다.

### 공통 모듈 사용 규칙

다음 ESLint 규칙은 테스트와 테스트 지원 파일을 제외한 모든 TypeScript 앱 코드(`apps/mobile/src/`의 모든 폴더와 `App.tsx`)에 `error`로 적용합니다. 규칙은 디자인 값 규칙과 같은 로컬 플러그인(`apps/mobile/eslint/eslint-plugin-orot-design/`)에 있고, 허용 파일은 `apps/mobile/.eslintrc.js`의 규칙 옵션 `allow`에 둡니다.

| 규칙 (`orot-design/`)            | 막는 것                                                                                                                 | 대신 쓰는 공통 모듈                                                                                                                                                              | 허용 위치 (`apps/mobile/` 기준)                                     |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `no-direct-native-modules`       | `react-native`의 `NativeModules`를 직접 읽거나 다시 내보내기                                                            | `src/native/requireNativeModule.ts`의 `optionalNativeModule`, `requireNativeModule`                                                                                              | `src/native/requireNativeModule.ts`, `src/providers/diagnostics.ts` |
| `no-direct-provider-diagnostics` | `OrotProviderDiagnostics` 모듈 조회(공통 조회 함수를 거친 경우 포함)                                                    | `src/providers/diagnostics.ts`의 `providerDiagnostic`, `readProviderDiagnosticsBridge`                                                                                           | `src/providers/diagnostics.ts`                                      |
| `no-direct-app-state-listener`   | `AppState.addEventListener`                                                                                             | `src/appEntry/appForeground.ts`의 `useAppForeground`, `useAppForegroundTransitions`, `subscribeToAppStateChanges`, `subscribeToMemoryWarnings`                                   | `src/appEntry/appForeground.ts`                                     |
| `no-raw-confirm-alert`           | 버튼이 정확히 두 개인 `Alert.alert`                                                                                     | `src/ui/confirmDialog.ts`의 `confirmDialog`, `presentConfirmation`                                                                                                               | `src/ui/confirmDialog.ts`                                           |
| `no-raw-date-formatting`         | `Intl.DateTimeFormat`, 날짜의 `toLocaleDateString`·`toLocaleTimeString`·`toLocaleString`, 손으로 조립한 `YYYY-MM-DD` 키 | 표기는 `src/i18n/`의 `formatDate`, `formatTime`, `formatDateTime`과 `dateDisplay.ts`, 시간대와 날짜 계산은 `src/i18n/civilTime.ts`, 날짜 키는 `packages/domain/src/localDate.ts` | `src/i18n/`(표기와 포맷터만, 날짜 키 조립은 제외)                   |

- 허용 목록에는 공통 모듈 자신만 넣습니다. 새 위반은 목록을 넓히지 않고 공통 모듈로 옮깁니다. 꼭 필요한 예외는 해당 줄에 이유를 적은 `eslint-disable-next-line`으로 표시합니다. 이유가 없으면 실패합니다.
- 확인 창은 결과를 기다려도 되면 `confirmDialog`를, 버튼을 누른 순간 소유권 확인과 실행을 동기로 마쳐야 하면 `presentConfirmation`을 씁니다. 동기 콜백을 `await`로 바꾸면 실행 시점이 달라집니다.

규칙은 한 파일의 구문만 보며 타입 정보를 쓰지 않습니다. 다음은 증명할 수 없으므로 보고하지 않고 리뷰에서 확인합니다.

- **날짜인지 알 수 없는 `toLocaleString`**: 숫자에도 같은 메서드가 있습니다. `new Date(...)`, `Date` 타입 표기, 날짜 전용 옵션(`month`, `timeZone` 등) 가운데 하나가 같은 파일에 보일 때만 날짜로 판정합니다. `record.savedAt.toLocaleString()`처럼 속성이나 다른 파일의 타입으로만 알 수 있는 값은 판정하지 않습니다.
- **날짜 키 조립**: 연·월·일을 `getFullYear`, `getMonth`, `getDate`(UTC 포함)로 읽고 `padStart`로 채워 `-`로 이은 경우만 찾습니다. `formatToParts` 결과나 문자열 조각을 이은 값, 다른 파일의 채우기 함수를 쓴 값, `toISOString().slice(0, 10)`은 찾지 않습니다. 패딩 없는 내부 식별자도 대상이 아닙니다.
- **길이를 알 수 없는 버튼 목록**: 전개 구문이 있거나 인자로 받은 버튼 배열은 판정하지 않습니다.
- **다른 파일을 거친 값**: 함수 인자로 받거나 다시 대입한 `AppState`, `Alert`, `Intl`은 추적하지 않습니다.
