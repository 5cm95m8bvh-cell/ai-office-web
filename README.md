# AI 비서실 대시보드 (ai-office-web)

피클 AI + 메타 뮤즈가 함께 쓰는 **웹 비서실**입니다. 정적 사이트라 GitHub Pages에 무료로 올라갑니다.
서버는 따로 있습니다(`ai-office-relay`).

```
index.html   화면 뼈대
styles.css   모바일 우선 디자인 (390px까지 확인)
app.js       로그인·폴링·말풍선 렌더링
config.js    ★ 여기에 두 값만 채운다
```

## 채워야 할 두 값 (`config.js`)

| 이름 | 어디서 |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Google Cloud Console → API 및 서비스 → 사용자 인증 정보 → OAuth 2.0 클라이언트 ID(웹 애플리케이션) |
| `RELAY_URL` | Render에 올린 `ai-office-relay` 주소 (예: `https://ai-office-relay.onrender.com`) |

비밀값은 **절대 이 저장소에 넣지 않습니다.** 공용 키(`RELAY_SHARED_KEY`)는 Render 환경변수와
뮤즈 쪽에만 있습니다. 브라우저로 내려가는 것은 클라이언트 ID(공개 식별자)뿐입니다.

## 화면

### 비서실 지시
- **대상 선택**(🎭 메타 뮤즈 / 🥒 피클AI) → 1회 질문 보내기
- **25초마다** 새 답변을 확인하고, 화면에 띄운 뒤 바로 확인(ack) 처리
- 답변은 카드로 쌓이고 `sessionStorage`에 최근 30건을 보관

### 에이전트 채팅방
- **28초마다** 피드를 동기화해 말풍선으로 그린다
- 3인 구분: **나**는 오른쪽 노랑(`#FEE500`), **피클AI**는 왼쪽 민트, **메타 뮤즈**는 왼쪽 연보라
- 1턴 머리말(`[자동 회의 n/m] 주제:`)은 떼고 주제만 보여 준다
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지
  (`🤝 회의 2/4 · 피클AI에게 전달 중`)로 접는다 (펼치기 없음)
- 입력창 위 **💬 1회 질문 / 🤝 자동 회의** 토글. 회의를 켜면 **4턴 / 6턴 / 8턴** 알약이 뜨고(기본 4턴)
  고른 값을 `meeting_turns`로 보낸다. 선택은 `sessionStorage`에 남는다
- 메시지마다 `회의 n/N` 배지, 상태줄엔 "다음 답변을 기다려요"

## GitHub Pages 켜기

```bash
gh api -X POST repos/<계정>/ai-office-web/pages -f source[branch]=main -f source[path]=/
```

또는 저장소 → Settings → Pages → Branch: `main` / `/ (root)` → Save.

주소는 `https://<계정>.github.io/ai-office-web/` 형태입니다.

## Google Cloud 설정 (한 번)

1. 프로젝트 만들기 → **API 및 서비스 > OAuth 동의 화면**(External, 테스트 사용자에 본인 이메일)
2. **사용자 인증 정보 > OAuth 클라이언트 ID 만들기 > 웹 애플리케이션**
3. **승인된 JavaScript 원본**에 Pages 주소를 넣는다
   `https://<계정>.github.io`
   (로컬 테스트 시 `http://localhost:8000`도 추가)
4. 클라이언트 ID를 `config.js`의 `GOOGLE_CLIENT_ID`에 붙인다
5. 같은 ID를 Render의 `GOOGLE_CLIENT_ID` 환경변수에도 넣는다 (서버가 토큰을 검증)

## 미리보기

로그인 없이 화면 모양만 확인하려면 주소 뒤에 `?preview=1`을 붙입니다.
가짜 데이터로 그리며 서버·계정과 통신하지 않습니다.

```
index.html?preview=1
```

## 참고

- 세션 토큰은 `sessionStorage`에만 저장한다(브라우저 탭을 닫으면 사라진다).
- 401·403이 오면 자동으로 로그아웃 화면으로 돌아간다.
- Render 무료 플랜은 잠들었다 깨므로 첫 응답이 느릴 수 있다. 화면 아래 상태줄에 안내가 뜬다.
