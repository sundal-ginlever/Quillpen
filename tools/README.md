# inbox-to-memos (맥미니용)

Quillpen 임시메모장(Supabase `q_inbox`)에 쌓인 메모를 맥미니의 Memos로 옮기고, 옮긴 메모는 `q_inbox`에서 지웁니다.

1. Supabase SQL Editor에서 `supabase_inbox.sql` 실행
2. `cp tools/.env.example tools/.env` 후 값 채우기
   - `SUPABASE_SERVICE_ROLE_KEY`: Supabase → Settings → API Keys → Secret keys에서 만든 `sb_secret_...` 키 (예전 service_role도 동작. 웹에 절대 넣지 말 것)
   - `QUILLPEN_USER_EMAIL`: 본인 Quillpen 로그인 이메일. 이 계정의 메모만 옮깁니다
   - `MEMOS_TOKEN`: Memos → 설정 → 내 계정 → 액세스 토큰 만들기
3. 확인: `node tools/inbox-to-memos.mjs --dry`
4. 상시 실행 (맥미니 `00_Memos/quillpen-inbox` 폴더에 복사했다면 `tools/` 없이): `pm2 start tools/inbox-to-memos.mjs --name quillpen-inbox --interpreter /opt/homebrew/bin/node && pm2 save`

기본 2분마다 확인합니다(`INTERVAL_SEC`). 옮긴 메모에는 `#quillpen` 태그가 붙습니다(`MEMOS_TAG`).
