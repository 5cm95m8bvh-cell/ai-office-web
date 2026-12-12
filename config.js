/* AI 비서실 대시보드 설정
 *
 * 이 파일에는 비밀값을 넣지 않는다. 브라우저로 그대로 내려가는 공개 파일이다.
 * 아래 두 값만 채우면 된다.
 *
 * 1) GOOGLE_CLIENT_ID
 *    Google Cloud Console > API 및 서비스 > 사용자 인증 정보
 *    > OAuth 2.0 클라이언트 ID (웹 애플리케이션)
 *
 * 2) RELAY_URL
 *    Render에 배포한 ai-office-relay 서버 주소 (끝에 / 없이)
 *
 * 공용 키(RELAY_SHARED_KEY)는 절대 여기에 넣지 않는다.
 * 그 키는 Render 환경변수와 메타 뮤즈 쪽(vault)에만 둔다.
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "424453600561-vrcjgg7rl8bl5dioi8gjb27g8lh8k3jp.apps.googleusercontent.com",
  RELAY_URL: "https://ai-office-relay-v42r.onrender.com",
};
