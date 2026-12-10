# Batch 3 모둠 공유 검수

입력 버전: `18a065f`, 브랜치: `feat/padlet-gap-b3`. 합성 데이터/PGlite/모의 Storage만 사용. 원격 DB·마이그레이션·배포·커밋·푸시 없음.

## 구현과 변경 경계

- `packages/server/policy/index.ts`: group 유효성, 글 읽기/쓰기, 섹션 목록·작성 목적지·초안 범위의 공통 정책.
- `packages/server/boards/index.ts`, `sections.ts`: BoardView/변경 응답 필터, 생성·이동 검사, 섹션 삭제 시 group 회수.
- `packages/server/drafts/index.ts`, `shares/index.ts`: 초안 범위/편집 원본 검사, group 목적지. 기존 공유 발급·회수·만료·참여 version 계약 재사용.
- `packages/contracts/index.ts`: shareInput/Share 확장, 끝에 ShareTargetType/BoardView.group_only 선언.
- `packages/db/schema.ts`, `supabase/migrations/202612100002_group_shares.sql`: `share_links_target_type_check`를 drop-if-exists/re-add하여 group 허용. 기존 마이그레이션 수정 없음.
- `apps/web/src/features/share/group-shares.tsx`, `group-shares.css`, `qr.ts`: 신규 일괄 QR·인쇄·학생 표식, 기존 QR 렌더러 공유.
- `apps/web/src/features/share/index.tsx`, `boards/index.tsx`, `boards/draft-compose.tsx`: 메뉴 연결, 모둠 전용 표시/회수, 학생 섹션 선택·초안 표시 제한.
- `tests/shares/group-shares.test.ts`, `tests/ui/group-shares.test.tsx`: 서버 23개, UI 8개 추가.
- `docs/PRD.md`, `docs/IMPLEMENTATION.md`, `docs/STATUS.md`, 이 기록: 요구사항·상태·인수인계.

## 실행 검증

- 기준 `npm test`: 229개 / 26개 파일 통과. 최종 `env -u DATABASE_URL npm run check`: 종료 코드 0, 260개 / 28개 파일 통과(서버 23·UI 8 추가), 타입 검사·린트·Vite 빌드·Worker dry-run·workerd smoke 통과.
- 처음 전체 검사에서 삭제 섹션 초안 복구 테스트 1개 실패: 활성 섹션 검사는 저장에만 적용하도록 수정 후 전체 통과. 그룹 범위 검사와 편집 원본 확인은 유지.
- 기본 Wrangler 로그 경로는 sandbox에서 쓰기 경고가 났으나 dry-run은 성공. 임시 로그 경로를 지정해 dry-run만 재확인했다. 포트 충돌은 발생하지 않았다.
- 테스트용 `node_modules`는 공유 원본을 수정하지 않도록 worktree 안에 복사했다. 기존 심볼릭 링크는 `/private/tmp/padlet-b3-node_modules-link`에 보존. 의존성 버전·잠금 파일 변경 없음.
- `git diff --check` 통과. 커밋·푸시·배포·원격 DB 적용은 사용자 범위 밖이므로 생략. 실제 기기·인쇄 검수는 미검증. batch 1의 신규 알림 API는 별도 worktree에 있어 병합 후 검사 필요.

## 읽기 경로 전수 점검

`canReadPost`의 모든 호출과 posts/comments/attachments SELECT 및 클라이언트 소비 경로를 검색했다.

|경로|권한/결과|근거|
|---|---|---|
|GET boards/:id, boards/:id/posts|canReadPost로 글 필터; group-only sections도 필터|boards/index.ts view/getBoardView, 신규 서버 테스트|
|POST/PATCH/DELETE 글·댓글·반응의 응답|잠금 안에서 계산한 접근으로 동일 view 사용|viewAfterWrite, 신규 생성/댓글/반응 테스트|
|GET posts/:id|필터된 BoardView에서 ID 검색; 범위 밖 404|신규 단건 테스트|
|댓글·반응 수·첨부 메타|visibleIds에 속하는 글만 조회·반환|view의 ANY 쿼리, 신규 집계 테스트|
|GET attachments/:id/content|boardAccess + canReadPost 후 Storage 호출; 다른 모둠 및 이동된 본인 글 거부|media/index.ts, getObject 호출 횟수 테스트|
|미게시 첨부|게시판 접근과 uploader 본인/교사 검사; 아직 섹션 없는 업로드 임시 파일|media/index.ts 읽기 점검; 게시 연결 시 목적지·소유권 검사 유지|
|GET realtime-ticket|최신 boardAccess, 60초 realtime-only capability; 내용 없음|realtime/index.ts/ticket.ts, 서명 검증 테스트|
|GET events / Supabase broadcast|SSE는 빈 연결/회수 및 version 알림, Supabase는 빈 invalidate; 매번 내용 API 재조회|realtime/index.ts, 마이그레이션 broadcast, 신규 SSE/회수 테스트|
|실시간 refetch/재연결|watchBoard → refresh → GET boards/:id 공통 필터|features/live/index.ts, 신규 ticket/refetch 테스트|
|GET drafts 목록/단건|본인 소유 + 현재 공유 범위 + 편집 대상 권한|drafts/index.ts, 신규 범위 축소 테스트; 삭제 섹션 초안의 기존 복구 테스트 유지|
|학생 최근 활동|필터된 BoardView의 글/댓글에서만 생성|ActivityPanel, 신규 UI 테스트|
|교사 activity / members / participants|can_manage 검사; 학생 403|members.ts/participants/index.ts, 신규 서버 테스트|
|GET export CSV|can_manage 검사 후 BoardView; 학생 403|exports/index.ts, 신규 서버 테스트|
|발표 / 게시판 인쇄|클라이언트의 필터된 BoardView만 사용; 별도 전체 조회 없음|presentation.tsx, 신규 발표 UI 테스트; 실제 인쇄 미검증|
|공유 목록/미리보기/참여|목록은 관리 교사만; preview는 participation_mode만; join 대상 존재/활성 검사|shares/index.ts, 기존/신규 공유 테스트|
|교사 홈 목록·복제·정렬 내부 조회|교사/소유·멤버/관리 권한 후 조회; 학생 경로 아님|boards/index.ts, sections.ts; 학생 정렬 거부 테스트|
|관리자 게시판·통계·감사·백업/파일 manifest/download|활성 관리자 전용; 유지보수 snapshot은 내부 경로|admin/index.ts/boards.ts, operations/index.ts/snapshot.ts; 기존 전체 테스트|
|별도 앱 알림 API|현재 입력 버전에 없음. batch 1 병합 후 추가 API도 공통 canReadPost/boardAccess 적용 확인 필요|server 전체 notification 검색; 본 배치에서 다른 worktree 수정 안 함|

## UI 검수

Design read: 한국어 중학생·교사용 협업 게시판, 기존 녹색 디자인·시스템 한글 폰트 유지, 장식 동작 추가 없음. 모둠당 QR 한 장과 큰 참여 코드를 중심으로 구성.

Code-only review; visual verification pending. jsdom으로 메뉴→발급→QR/회수, 일괄 카드/인쇄 호출, QR 실패 재시도, 빈 상태, 학생 섹션/초안/활동·발표를 실행했다. 실제 렌더링·기기·종이 출력은 확인하지 않았다.

|Pre-flight 항목|상태|근거/제한|
|---|---|---|
|대상에 맞는 결정|pass|모둠별 제목·QR·코드를 한 카드로 배부|
|hero 구성|N/A|추가 hero 없음|
|아이콘|pass|기존 lucide QrCode/Printer 재사용|
|반복 구조|pass|섹션 수에 따라 카드 생성, UI 테스트|
|글자 위계|unverified|CSS 크기 정의, 실제 렌더링 미검증|
|색 역할|pass|기존 CSS 변수와 기존 QR 색 재사용|
|본문 폭/줄바꿈|unverified|keep-all/anywhere 적용, 실제 줄바꿈 미검증|
|불필요한 영역|pass|안내·생성/인쇄·카드 각각 기능 있음|
|대비|unverified|실제 계산/렌더링 미검증|
|키보드/가시 초점|unverified|기존 Dialog, Escape는 jsdom 통과; 가시 초점 미검증|
|감소 동작|unverified|신규 CSS reduce 처리; 런타임 미검증|
|한글 폰트/keep-all|pass|기존 한글 폰트 스택 유지, group CSS keep-all|
|390px 가로 넘침|unverified|한 열 CSS, 실제 화면 미검증|
|기존 토큰 보존|pass|globals.css 수정 없음|
|수업/인쇄|unverified|학생 개인정보 추가 수집 없음, A4 2열 CSS; 실제 인쇄 미검증|

Pre-flight: 7/14 passed; fixed: none; failed: none; unverified: typography, wrapping, contrast, visible focus, reduced motion, 390px, print; N/A: hero.

6개 시각 점수(독창성·타이포·색·위계·완성도·접근성)는 모두 N/V. 남은 검수는 실제 휴대전화 QR 스캔·프로젝터·키보드·A4 페이지 나눔이다.
