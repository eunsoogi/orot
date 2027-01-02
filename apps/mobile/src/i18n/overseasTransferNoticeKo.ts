import type { PrivacyNoticeDocumentContent } from './privacyNoticeTypes';
import {
  privacyFeatureTransferItemsKo,
  privacyNoticeSharedLeadKo,
} from './privacySharedTransferDetailsKo';

/** Full Korean international transfer notice without unconfirmed placeholders or fixed vendors. */
export const overseasTransferNoticeKo: PrivacyNoticeDocumentContent = {
  id: 'overseas',
  draftStatus: privacyNoticeSharedLeadKo.draftStatus,
  title: '오롯 개인정보 국외 이전 안내',
  localOnlyLead: privacyNoticeSharedLeadKo.localOnlyLead,
  unifiedConsentLead: privacyNoticeSharedLeadKo.unifiedConsentLead,
  sections: [
    {
      id: 'when-overseas-transfer-occurs',
      heading: '1. 국외 이전이 발생하는 경우',
      paragraphs: [
        '외부 AI, 공개 검색 또는 클라우드 백업을 이용할 때 해외에서 정보를 제공받거나 조회, 처리, 보관하면 국외 이전에 해당할 수 있습니다. 기기 안에서만 끝나는 분석은 해당 분석 내용을 국외로 보내지 않습니다. 서비스 브랜드나 본사 소재지만으로 처리 국가를 정하지 않습니다.',
      ],
    },
    {
      id: 'transfer-scope-by-feature',
      heading: '2. 기능별 전송 범위',
      paragraphs: [
        '아래는 기능별로 전송될 수 있는 항목입니다. 모든 항목을 매번 보내는 것은 아닙니다.',
      ],
      items: [
        {
          id: 'external-ai-connection',
          title: '외부 AI 연결',
          summary:
            '시점과 방법: 로그인이나 연결 확인 또는 갱신 시 네트워크 인증',
          detail:
            '항목과 목적: 계정 연결에 필요한 인증 정보와 요청 정보로 이용 권한 확인',
        },
        {
          id: 'conversation-and-analysis',
          title: '대화와 분석',
          summary: '시점과 방법: 요청 실행 중 선택한 서비스의 API로 전송',
          detail:
            '항목과 목적: 질문, 필요한 대화와 기억, 허용된 기록 일부, 문서 추출 내용, 허용된 사진 사본과 서비스에 따라 PDF나 UTF-8 TXT 파일 원본 등으로 답변과 요약 작성',
        },
        {
          id: 'external-voice',
          title: '외부 음성 기능',
          summary: '시점과 방법: 외부 음성 처리를 사용하는 동안 서비스에 전송',
          detail:
            '항목과 목적: 음성 입력과 필요한 대화 맥락으로 음성 인식과 응답 생성',
        },
        {
          id: 'medical-literature-search',
          title: '의학 문헌 검색',
          summary: '시점과 방법: 검색 시 Europe PMC로 직접 요청',
          detail: '항목과 목적: 의학 검색어로 문헌 검색',
        },
        {
          id: 'public-web-search',
          title: '공개 웹 검색',
          summary:
            '시점과 방법: 검색 시 ChatGPT 또는 {searchApis}의 검색 기능에 요청',
          detail: '항목과 목적: 공개 주제 검색어로 웹 자료 검색',
        },
        {
          id: 'icloud-backup-scope',
          title: 'iCloud 백업',
          summary:
            '시점과 방법: 백업이 켜진 상태에서 자동 또는 수동으로 백업하거나 복원할 때',
          detail: '항목과 목적: 백업 대상 기록과 파일을 보관하고 복원',
        },
      ],
    },
    {
      id: 'overseas-feature-transfer-details',
      heading: privacyNoticeSharedLeadKo.featureTransferHeading,
      items: privacyFeatureTransferItemsKo,
    },
    {
      id: 'actual-recipient-disclosure',
      heading: '3. 실제 이전처 확인 안내',
      paragraphs: [
        '실제 수신처와 처리 조건은 선택한 외부 AI 서비스와 계정 유형, Apple 원격 분석, Europe PMC 문헌 검색, 공개 웹 검색, Hugging Face 모델 파일 요청, iCloud 백업 설정에 따라 달라집니다. 로그인, API, 음성 처리의 수신자가 다르면 각각 구분해 적용합니다.',
        '동의에 근거하는 이전은 정보를 보내기 전 외부 전송 동의 화면에서 실제 받는 곳, 사용할 모델, 전송 범위를 확인할 수 있습니다. 선택한 서비스의 최신 약관과 개인정보 처리방침도 함께 확인해 주세요.',
      ],
    },
    {
      id: 'refusal-and-impact',
      heading: '4. 거부 방법과 영향',
      paragraphs: [
        '동의에 근거하는 이전은 동의하지 않을 수 있습니다. 동의하지 않으면 해당 서비스로 보내는 기능은 사용할 수 없으며, 기기에서 지원하는 로컬 기능을 이용할 수 있습니다. 외부 전송 동의는 설정 > 개인정보 처리방침에서 철회할 수 있으며, 이때 외부 AI와 외부 검색 동의가 함께 철회됩니다. 백업은 별도로 관리하세요. 동의 철회만으로 백업은 중지되지 않습니다.',
      ],
    },
    {
      id: 'already-transferred-data',
      heading: '5. 이미 전송된 자료',
      paragraphs: [
        '철회 전에 전송된 정보는 수신자별 보유기간과 적용 법령에 따라 처리됩니다. 기기에서 자료를 삭제해도 외부 사본까지 즉시 삭제되지는 않습니다. 이미 전송된 자료의 열람, 삭제, 처리정지는 해당 수신 서비스의 안내에 따라 요청할 수 있습니다.',
      ],
    },
  ],
};
