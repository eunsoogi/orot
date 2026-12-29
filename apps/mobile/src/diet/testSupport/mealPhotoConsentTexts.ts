/** The exact words of the unified consent for each use of meal photos. */
export const menuText = (recipient: string, model: string) =>
  `식사를 등록할 때와 식사 화면에서 메뉴 찾기를 누를 때, 그 식사의 사진 전부를 ${recipient}의 ${model}로 보내 메뉴 이름을 찾아요. 사진에 보이는 사람, 장소, 글자도 함께 전송돼요. 위치 정보는 지우고 보내요. 시각, 인원, 건강 기록, 다른 대화는 보내지 않아요. 사진이 많으면 여러 번 나눠 분석하며, 선택한 모델에 따라 이용료가 늘 수 있어요. 등록할 때 자동으로 보내는 것은 식단 설정에서 끌 수 있어요.`;
export const dayText = (recipient: string, model: string) =>
  `이날 사진 분류를 누르면 고른 날짜에 찍은 사진의 축소본과 음식 여부를 묻는 질문을 ${recipient}의 ${model}로 보내요. 음식이 아닌 사진도 포함돼요. 사진 속 사람, 장소, 글자도 전송돼요. 위치 정보는 지우고 긴 변 512px 이하로 줄여요. 이용료가 발생할 수 있어요.`;
