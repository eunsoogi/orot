import { conversationMaterialsKo } from './conversationMaterialsKo';
import { realtimeToolConsentKo } from './realtimeToolConsentKo';
import { calendarDisplayKo } from './calendarDisplayKo';
import { overviewWidgetStatesKo } from './overviewWidgetStatesKo';
import { historyDisplayKo } from './historyDisplayKo';
import { dailySynthesisKo } from './dailySynthesisKo';
import { computedQuantityKo } from './computedQuantityKo';
import { computedTopicKo } from './computedTopicKo';
import { computedLimitsKo } from './computedLimitsKo';
import { healthSemanticKo } from './healthSemanticKo';
import { sourceDisplayKo } from './sourceDisplayKo';
import { legacySymptomKo } from './legacySymptomKo';
import { realtimeDisplayKo } from './realtimeDisplayKo';
import { visitQuestionDisplayKo } from './visitQuestionDisplayKo';
import { summaryEvidenceKo } from './summaryEvidenceKo';
import { summaryHistoryKo } from './summaryHistoryKo';
import { recordingExportKo } from './recordingExportKo';
import { dailyGuidanceKo } from './dailyGuidanceKo';
import { savedMemoryKo } from './savedMemoryKo';
import { healthContextCopyKo } from './healthContextCopyKo';
import { evidenceSourceKo } from './evidenceSourceKo';
import { evidenceValuesKo } from './evidenceValuesKo';
import { modelSettingsKo } from './modelSettings';
import { nextVisitCopyKo } from './nextVisitCopyKo';
import { encounterReviewCopyKo } from './encounterReviewCopyKo';
import { nutritionReferenceKo } from './nutritionReferenceKo';
import { aiToolCatalogKo } from './aiToolCatalogKo';
import { dietPhotoKo } from './dietPhotoKo';
import { dietKo } from './dietKo';
import { dietOnDeviceKo } from './dietOnDeviceKo';
import { dietNutritionKo } from './dietNutritionKo';

/** Incremental UI-copy migrations share one catalog entry point. */
export const localizedCopyKo = {
  'provider.usage.title': '사용량',
  'provider.usage.fiveHour': '5시간 한도',
  'provider.usage.weekly': '주간 한도',
  'provider.usage.billing': '크레딧 사용량',
  'provider.usage.loading': '사용량 확인 중',
  'provider.usage.unavailable': '앱에서 사용량을 확인할 수 없어요.',
  'provider.usage.failed': '사용량을 불러오지 못했어요.',
  'provider.usage.percent': '{value}% 남음',
  'provider.usage.reset': '{time}에 초기화',
  'provider.usage.credits': '{value} 크레딧',
  'provider.usage.amountOf': '{used} / {maximum}',
  'provider.usage.open': '제공자에서 사용량 확인',
  'provider.usage.openCredits': '제공자에서 크레딧 확인',
  'provider.usage.openPromotionalCredits': 'Google Cloud 프로모션 크레딧 확인',
  'provider.usage.openGeminiBilling': 'Google AI Studio 결제 확인',
  'provider.usage.openHint': '제공자의 공식 페이지를 브라우저에서 열어요.',
  'app.startup.migratingDatabase': '저장된 데이터를 업데이트하고 있어요.',
  ...realtimeToolConsentKo,
  ...nutritionReferenceKo,
  ...aiToolCatalogKo,
  ...dietNutritionKo,
  ...calendarDisplayKo,
  ...historyDisplayKo,
  ...dailySynthesisKo,
  ...computedQuantityKo,
  ...computedTopicKo,
  ...computedLimitsKo,
  ...healthSemanticKo,
  ...sourceDisplayKo,
  ...legacySymptomKo,
  ...realtimeDisplayKo,
  ...visitQuestionDisplayKo,
  ...summaryEvidenceKo,
  ...summaryHistoryKo,
  ...recordingExportKo,
  ...dailyGuidanceKo,
  ...savedMemoryKo,
  ...conversationMaterialsKo,
  ...healthContextCopyKo,
  ...evidenceSourceKo,
  ...evidenceValuesKo,
  ...modelSettingsKo,
  ...nextVisitCopyKo,
  ...encounterReviewCopyKo,
  'settings.processWitness.read': '이 실행의 진단 상태 확인',
  'settings.processWitness.reading': '진단 상태 확인 중',
  'settings.processWitness.unavailable': '진단 상태를 확인할 수 없어요.',
  'settings.processWitness.launchConfirmed': '앱 시작 확인',
  'settings.processWitness.launchMissing': '앱 시작 확인 안 됨',
  'settings.processWitness.bridgeConfirmed': 'JS 연결 확인',
  'settings.processWitness.bridgeMissing': 'JS 연결 확인 안 됨',
  ...dietPhotoKo,
  ...dietKo,
  ...dietOnDeviceKo,
  ...overviewWidgetStatesKo,
} as const;
