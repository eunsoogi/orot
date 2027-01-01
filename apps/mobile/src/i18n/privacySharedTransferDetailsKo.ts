import type { PrivacyNoticeItem } from './privacyNoticeTypes';

/** Shared lead statements and feature-specific transfer disclosures reused by both notices.
 * Names in braces come from the provider registry when the notice is resolved. */
export const privacyNoticeSharedLeadKo = {
  draftStatus:
    '시행 전 검토안입니다. 문의처, 시행일, 받는 곳별 세부 사항은 확정한 뒤 추가합니다.',
  localOnlyLead:
    '기기 내 모델로만 분석할 때는 개인정보를 외부로 전송하지 않습니다. 외부 검색이나 클라우드 백업 등 별도로 켠 기능은 아래 설명에 따라 정보를 전송할 수 있습니다.',
  unifiedConsentLead:
    '국외 이전 동의는 모델 설정을 저장할 때 외부 전송 동의 화면에서 선택합니다. 이 문서를 읽는 것만으로는 동의가 저장되지 않습니다.',
  featureTransferHeading: '기능에 따라 달라지는 전송 내용',
} as const;

export const privacyFeatureTransferItemsKo: readonly PrivacyNoticeItem[] = [
  {
    id: 'free-tier-terms',
    title: '{freeTierApis} 이용 시 주의',
    summary:
      'Google의 무료 서비스 약관이 적용되면 입력과 답변이 서비스 개선에 사용되고 사람이 검토할 수 있습니다. 이 경우 건강 기록 등 민감정보와 개인정보, 기밀정보를 보내지 마세요.',
    link: {
      id: 'free-tier-terms-link',
      label: 'Google의 무료 서비스 약관 보기',
      url: 'https://aistudio.google.com/docs/terms#unpaid-services',
    },
  },
  {
    id: 'remote-analysis-and-files',
    title: '원격 분석',
    summary:
      'Apple Private Cloud Compute가 제공되고 이를 선택하면 요청에 필요한 내용이 기기 밖에서 처리됩니다. 외부 AI에 문서를 첨부할 때 {documentApis}를 사용하면 선택 방식에 따라 PDF나 UTF-8 TXT 파일 원본이 전송될 수 있습니다. 외부 AI로 하루 요약을 만들 때는 가져온 진료 문서의 제목, 날짜, 본문에서 읽은 글도 전송될 수 있습니다. 이때 연결된 기억과 저장한 AI 요약, 대화 답변, 조사 결과는 내용 없이 연결 여부와 시각만 전송합니다.',
  },
  {
    id: 'photo-and-calendar-classification',
    title: '사진과 일정 분류',
    summary:
      '외부 분류를 허용하면 선택한 날의 사진을 위치 정보 없이 긴 변 512픽셀 이하로 줄여 보냅니다. 음식이 아닌 사진도 포함될 수 있으며 화면 속 사람, 장소, 글자는 보일 수 있습니다. 외부 일정 분류에는 조회 기간의 후보 일정 제목과 시간이 사용됩니다.',
  },
  {
    id: 'public-search-paths',
    title: '검색',
    summary:
      '의학 문헌 검색은 동의한 경우 기기 내 모델을 사용해도 EMBL-EBI의 Europe PMC로 검색어를 보낼 수 있습니다. 공개 웹 검색은 ChatGPT 또는 {searchApis}의 웹 검색 기능을 통해 처리합니다. 두 검색의 수신처는 다를 수 있습니다.',
  },
  {
    id: 'voice-calls',
    title: '음성 통화',
    summary:
      'OpenAI 실시간 통화에는 마이크 음성과 해당 통화 대화가 전송됩니다. 기록 조회를 따로 허용하고 연결하면 별도 OpenAI Responses 모델에 질문과 허용한 건강 기록, 문서에서 추출한 글, 전사문, 기억, 예약이나 일정 제목 등이 전송될 수 있습니다. Apple 시스템 음성은 기기에서 음성을 처리하며 대화 AI에는 텍스트가 전달됩니다.',
  },
  {
    id: 'consent-receipts',
    title: '동의 내역',
    summary:
      '동의 확인용 해시값과 계속 허용한 서비스, 모델, 수신자, 계정 연결 구분값, 목적, 자료 종류, 출처 유형을 저장합니다. 국외 이전 동의 여부도 문서 버전과 함께 저장합니다. 동의 내역에는 전송 원문과 기록 ID를 저장하지 않습니다. 외부 AI 전송 동의를 철회하면 식사 등록 시 메뉴 사진 자동 분석도 꺼집니다.',
  },
  {
    id: 'conversation-and-menu-photos',
    title: '사진',
    summary:
      '대화에 직접 첨부한 사진은 위치 정보를 제거하고 긴 변을 최대 1,440픽셀로 조정한 사본으로 전송합니다. 이 사본은 허용 범위 안에서 보고서 생성에도 사용될 수 있습니다. 식사 메뉴를 찾을 때는 위치 정보를 제거한 사진 사본을 긴 변 최대 1,440픽셀로 보냅니다.',
  },
  {
    id: 'organization-connection',
    title: '연결 관리',
    summary:
      '{organizationApis} 조직 키를 연결할 때 워크스페이스 목록을 확인하고, 권한에 따라 사용량과 비용 집계를 조회할 수 있습니다.',
  },
  {
    id: 'local-model-download',
    title: '모델 받기',
    summary:
      '기기 내 검색용 모델을 받을 때 Hugging Face에 파일을 요청합니다. 파일 요청에 따른 네트워크 접속과 기록 분석은 별개입니다.',
  },
  {
    id: 'icloud-backup',
    title: '백업',
    summary:
      'iCloud 백업을 지원하는 버전에서 이 기능을 켜면 백업에는 기기에서 암호화한 기록과 녹음, 의료 문서, 식단 사진이 포함됩니다. 대화 글과 답변은 백업에 포함되지만 대화에 직접 첨부해 전송한 사진 사본은 오롯 iCloud 백업과 iOS 기기 백업에서 제외됩니다. 기기에서 삭제한 기록과 사진은 백업에 남을 수 있습니다. 오롯은 새 백업이 완료되면 설치별 최근 백업 3개, 오늘을 포함한 최근 7일의 날짜별 마지막 백업, 이번 주를 포함한 최근 4주의 주별 마지막 백업을 남기고 나머지는 보관 기준에 따라 정리를 시도합니다. 새 백업이 완료되지 않거나 최근 백업 3개에 포함된 경우 이전 백업이 4주보다 오래 남을 수 있습니다. 오롯에서는 개별 백업을 삭제할 수 없습니다. 이 기준은 Apple의 자체 보관기간을 의미하지 않습니다.',
  },
];
