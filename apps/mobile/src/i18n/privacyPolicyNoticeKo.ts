import type { PrivacyNoticeDocumentContent } from './privacyNoticeTypes';
import {
  privacyFeatureTransferItemsKo,
  privacyNoticeSharedLeadKo,
} from './privacySharedTransferDetailsKo';

/** Full Korean privacy policy notice without unconfirmed placeholders or operator identity fields. */
export const privacyPolicyNoticeKo: PrivacyNoticeDocumentContent = {
  id: 'privacy',
  draftStatus: privacyNoticeSharedLeadKo.draftStatus,
  title: '오롯 개인정보 처리방침',
  localOnlyLead: privacyNoticeSharedLeadKo.localOnlyLead,
  unifiedConsentLead: privacyNoticeSharedLeadKo.unifiedConsentLead,
  sections: [
    {
      id: 'scope',
      heading: '1. 적용 범위',
      paragraphs: [
        '이 방침은 오롯에서 기록을 작성하고 불러오거나 AI로 정리하고 백업할 때 적용됩니다. 기기 안에서 처리한 정보와 외부 서비스에 보낸 정보를 구분하며, 기기에 저장했다는 이유만으로 운영자가 해당 내용을 열람하는 것은 아닙니다.',
        '오롯은 만 14세 이상만 이용할 수 있습니다. 만 14세 미만 아동은 이용 대상이 아니며, 법정대리인 동의 절차를 두지 않습니다.',
      ],
    },
    {
      id: 'purposes-and-items',
      heading: '2. 처리 목적과 항목',
      items: [
        {
          id: 'records-and-search',
          title: '기록과 검색',
          summary:
            '처리하는 정보: 직접 입력한 증상, 병력, 복약, 진료 정보, 식단, 날짜, 사진, 문서와 추출한 글자',
          detail: '목적: 기록 작성, 연결, 검색과 표시',
        },
        {
          id: 'health-and-calendar',
          title: '건강 앱과 캘린더',
          summary:
            '처리하는 정보: 접근을 허용한 건강 측정값과 활동 및 수면 기록, 선택한 일정과 시간, 분류할 때 조회 기간에 포함된 후보 일정의 제목과 시간',
          detail: '목적: 기록 가져오기, 변화 확인, 일정 분류',
        },
        {
          id: 'recording-and-voice',
          title: '녹음과 음성',
          summary: '처리하는 정보: 마이크 입력, 저장한 녹음, 전사문, 대화 자막',
          detail: '목적: 음성 입력, 전사, 대화와 요약',
        },
        {
          id: 'ai-analysis-and-chat',
          title: 'AI 분석과 대화',
          summary:
            '처리하는 정보: 질문, 필요한 이전 대화와 기억, 기록, 허용한 첨부 자료, 생성된 답변, 요약, 진료 질문 및 출처',
          detail: '목적: 답변 작성, 분석, 결과 저장과 다시 보기',
        },
        {
          id: 'connections-and-consent',
          title: '연결과 동의 관리',
          summary:
            '처리하는 정보: 서비스 계정 식별 정보, 인증 정보, 모델과 기능, 전송 허용 범위 및 동의 확인값',
          detail: '목적: 연결 유지, 전송 권한 확인과 철회',
        },
        {
          id: 'optional-backup',
          title: '선택 백업',
          summary:
            '처리하는 정보: 백업 대상 앱 기록, 첨부 및 복원에 필요한 정보',
          detail: '목적: iCloud 백업과 복원',
        },
      ],
      paragraphs: [
        '직접 입력하거나 선택한 자료와 권한을 허용한 연동 서비스에서 정보를 얻습니다. 사진에는 타인의 정보가 포함될 수 있으므로 필요한 부분만 선택해 주세요.',
      ],
    },
    {
      id: 'legal-basis-and-choice',
      heading: '3. 처리 근거와 선택권',
      paragraphs: [
        '서비스 제공에 필요한 처리와 선택 기능에 대한 동의를 구분합니다. 건강정보 등 민감정보를 동의에 근거해 처리할 때에는 일반 개인정보와 별도로 동의를 받습니다. 기기 접근 권한과 외부 전송 동의는 별개입니다. 선택 권한을 거절하면 해당 자료 가져오기나 분석이 제한됩니다.',
      ],
    },
    {
      id: 'ai-and-external-services',
      heading: '4. AI와 외부 서비스',
      paragraphs: [
        '기기 안에서만 분석하는 경우 해당 분석을 위해 내용을 외부 AI에 보내지 않습니다. 외부 AI를 사용하면 선택한 서비스에 질문과 허용한 범위의 관련 자료가 전송될 수 있습니다. 대화에 첨부한 사진은 위치 정보를 제거한 사본으로 분석합니다. 같은 계정, 모델, 기능, 범위에 대한 동의는 같은 범위의 새 기록에도 적용될 수 있습니다. 전송 동의 확인용 해시값은 전송 원문과 다릅니다. 대화와 기록은 동의 내역과 별도로 저장됩니다.',
        '공개 웹 검색의 별도 수신자에게 AI 동의가 자동으로 적용되지 않습니다. 외부 처리와 백업의 세부 사항은 함께 제공하는 개인정보 국외 이전 안내에서 확인할 수 있습니다.',
      ],
    },
    {
      id: 'feature-transfer-details',
      heading: privacyNoticeSharedLeadKo.featureTransferHeading,
      items: privacyFeatureTransferItemsKo,
    },
    {
      id: 'retention-and-deletion',
      heading: '5. 보유기간과 파기',
      paragraphs: [
        '기기 기록과 AI 결과는 사용자가 삭제할 때까지 보관하는 것을 기준으로 합니다. 설정의 모든 데이터 지우기는 건강 기록, 직접 입력한 이력, 녹음과 전사, 문서, 식단과 사진, 대화, 기억과 AI 결과를 삭제합니다. 설정, 동의와 AI 서비스 로그인은 남습니다. 건강 앱과 캘린더 가져오기는 꺼지며 다시 켜면 기록을 다시 가져올 수 있습니다. 원래 앱에 있는 정보와 iCloud 백업은 이 작업으로 즉시 삭제되지 않습니다.',
        '처리 목적이 끝나거나 보유기간이 지나면 복구할 수 없도록 파기합니다. 법령상 보존이 필요한 정보는 별도로 관리하고 기간 종료 후 파기합니다.',
      ],
    },
    {
      id: 'permissions-and-withdrawal',
      heading: '6. 권한과 동의 철회',
      paragraphs: [
        '기기 설정에서 접근 권한을 바꾸고, 오롯의 설정 > 개인정보 처리방침에서 전송 동의를 철회할 수 있습니다. 외부 AI 전송 동의와 국외 이전 동의는 각각 철회할 수 있고, 하나라도 철회하면 자동 승인이 해제되어 외부로 보내지 않습니다. 다음 외부 전송에는 다시 동의해야 합니다. 이 작업은 기존 기록이나 외부 서비스가 이미 받은 사본을 지우지 않습니다.',
      ],
    },
    {
      id: 'safeguards-and-rights',
      heading: '7. 보호조치와 권리',
      paragraphs: [
        '기기 저장소 암호화와 기능별 접근 권한 확인으로 정보를 보호합니다. 기기 잠금과 계정 보안을 유지해 주세요. 이용자와 적법한 대리인은 열람, 정정, 삭제, 처리정지, 동의 철회를 요청할 수 있으며, 본인 또는 대리 권한을 확인한 뒤 처리 결과와 제한 사유를 안내합니다. 문의할 때 건강 기록 원문이나 인증키를 보내지 마세요.',
      ],
    },
    {
      id: 'remedies-and-changes',
      heading: '8. 고충 처리와 변경',
      paragraphs: [
        '개인정보 침해 상담은 개인정보침해 신고센터, 분쟁 조정은 개인정보분쟁조정위원회에 신청할 수 있습니다. 방침 변경 시 앱에서 변경 내용과 시행일을 알리고 필요한 경우 다시 동의를 받습니다.',
      ],
      links: [
        {
          id: 'kisa-privacy',
          label: '개인정보침해 신고센터 열기',
          url: 'https://privacy.kisa.or.kr/',
        },
        {
          id: 'kopico-dispute',
          label: '개인정보분쟁조정위원회 열기',
          url: 'https://www.kopico.go.kr/',
        },
      ],
    },
  ],
};
