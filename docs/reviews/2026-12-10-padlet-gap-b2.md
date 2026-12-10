# 배치 2 인수인계 / 검수

입력: `feat/padlet-gap-b2`, HEAD `18a065f`. 커밋·push·배포·원격 마이그레이션 없음. 이 문서는 배치 2만 다룬다.

## 변경 파일

- 계약/DB: `packages/contracts/index.ts`, `packages/db/schema.ts`, `supabase/migrations/202612100001_padlet_gap.sql`, `supabase/security.sql`.
- 서버: `packages/server/boards/index.ts`, `packages/server/boards/reactions.ts`, `packages/server/common/word-filter.ts`, `packages/server/exports/index.ts`.
- 점수 보존: `packages/db/backup.ts`, `packages/server/operations/snapshot.ts`.
- UI 연결: `apps/web/src/features/boards/index.tsx`, `draft-compose.tsx`.
- 새 UI: 같은 디렉터리의 `format-posts.tsx`, `gap-formats.css`, `interaction-settings.tsx`, `post-actions.tsx`, `reaction-controls.tsx`, `template-picker.tsx`.
- 신규 테스트: `tests/boards/padlet-gap-b2.test.ts`, `tests/boards/word-filter.test.ts`, `tests/ui/padlet-gap-b2.test.tsx`.
- 기존 검증 경로 확장: `tests/free/supabase-policy.test.ts`(모든 마이그레이션 순차 적용·신규 마이그레이션 재적용·점수 테이블 RLS/권한).
- 계약/버전 입력 반영: `tests/ui/board-fixture.ts`, `tests/drafts/draft-compose.test.tsx`, `tests/security/auth-policy.test.ts`, `tests/boards/boards.test.ts`, `tests/boards/classroom-improvements.test.ts`, `tests/integration/classroom.test.ts`.
- 요구/상태: `docs/PRD.md`, `docs/IMPLEMENTATION.md`, `docs/STATUS.md`, 이 문서.

## 통합 시 유지할 계약

- DB DDL은 schema.ts 끝에만 추가했다. 기존 마이그레이션은 불변이며 새 버전은 `202612100001` 하나다. 배치 3의 `202612100002`, 배치 4의 `202612100003`은 건드리지 않았다.
- 신규 타입·상수는 contracts 말미에 선언했다. 불가피한 기존 변경은 BoardFormat, boardInput, PostView의 filter_reason 제외 타입이다.
- 반응은 글 `version` 필수다. 기존 `liked` 요청도 version이 필요하며 모든 UI는 `{version,value?}`를 보낸다. 재시도는 같은 Idempotency-Key를 사용한다. 같은 키에 다른 값은 409.
- Batch 1 UI 병합 시 PostActions에 카드 메뉴를 통합한다. ReactionControls를 기존 좋아요 버튼으로 덮어쓰지 않는다. FormatPosts는 기존 PostCard 렌더를 받아 타임라인/표 상세를 구성한다. 표 상세에서 수정/공유를 열 때 상세 창을 먼저 닫는다.
- Batch 4 작성 UI 병합 시 DraftCompose의 `PostCreateResult.filtered`를 BoardView의 작성 결과 안내로 전달하는 한 줄을 보존한다.
- Batch 3 접근 범위는 공통 canReadPost/canWritePost에 계속 위임한다. gradeIds는 권한 필터를 통과한 글 가운데 관리자/작성자만 대상으로 삼는다.

## 확인한 보안·데이터 경로

- grade는 별도 테이블이며 현재 grade 모드에서 관리자/작성자만 필드 자체를 받는다. 타인에게는 null 필드도 보내지 않는다. 필터 사유는 관리자만 받는다.
- 글 단건/게시판/글 목록은 동일 BoardView DTO를 사용한다. Realtime의 공통 재조회도 같은 경로다. Supabase 알림은 기존 빈 payload를 유지한다.
- CSV는 관리자 전용이며 permission-filtered view의 관리 권한도 재확인한다. 발표 화면은 점수·필터 사유를 출력하지 않는다. 활동 API는 관리자만 읽고 감사 기록에 점수·금칙어 원문을 넣지 않는다.
- 점수는 한 번의 배치 쿼리로 조회한다. 타인 글밖에 없는 학생에게는 점수 쿼리 자체를 하지 않는다. 기존 query-budget 상한은 수정하지 않았다.
- 기존 반응 행과 점수는 모드 전환 시 지우지 않는다. 새/이전 학교 백업의 점수 복원을 검증했다. 이전 백업은 기존 점수를 삭제하지 않는다.

## 실행 증거

- 기준선: 26개 파일, 229개 테스트 통과 (`/private/tmp/padlet-b2-baseline.log`).
- 첫 전체 검사: 305개 테스트·타입·린트·Vite 빌드·Worker dry-run/smoke 통과 (`/private/tmp/padlet-b2-check.log`).
- 최종 전체 검사: 29개 파일 **308개 테스트 통과**(229 → +79), 타입·린트·Vite·Wrangler dry-run·workerd smoke 모두 성공 (`/private/tmp/padlet-b2-check-final.log`). `git diff --check` 통과.
- 반응 version 필수화 이후 관련 142개 테스트 통과 (`/private/tmp/padlet-b2-final-targeted.log`).
- `.env*` 값을 열지 않았고 원격 DB 연결을 막기 위해 최종 검사는 빈 DATABASE_URL을 지정했다. Vite 캐시는 작업 폴더 안에 두고 기존 공유 패키지에 연결했다. 의존성·잠금 파일 변경은 없다.
- Wrangler 로그의 사용자 홈 쓰기 실패는 `WRANGLER_LOG_PATH`를 임시 경로로 지정하여 해소했다. dry-run 명령은 프로젝트 설치 버전의 도움말과 [공식 문서](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)로 확인했다.

## UI code-only pre-flight

Design read: 중학교 교사·학생용 한국어 협업 게시판, 기존 초록/흰색 토큰과 카드·대화상자 체계 유지, 새 장식 모션 없음.

실행한 UI 검증: jsdom 기반 타임라인 정렬·표 행 Enter/클릭·초점 복귀·별점/투표 입력·점수 권한·템플릿 선택·설정 저장·필터 결과 안내·표 상세에서 수정 전환. 실제 브라우저는 서버 `listen EPERM` 후 권한 요청이 `approval request failed`로 실패하여 실행하지 못했다. 스크린샷은 없고 실제 390px/1440px 검수는 미검증이다.

|스킬 체크 항목|판정|근거|
|---|---|---|
|대상에 맞는 결정|pass|섹션 칩·타임라인 선/점, 비교용 표와 교사 전용 점수 입력|
|히어로 구성|N/A|히어로 변경 없음|
|아이콘|pass|기존 lucide 사용, 이모지 UI 없음|
|반복 카드 배열|pass|템플릿 7개 2열/모바일 1열, 타임라인은 순서에 따른 단일 행|
|글자 위계|unverified|실제 렌더링 미실행|
|색상 역할|pass|새 CSS는 기존 --ink/primary/white/page/line/accent 재사용|
|본문 폭·줄바꿈|unverified|CSS의 min-width/overflow/keep-all 검토, 실제 렌더링 미실행|
|불필요한 섹션|pass|추가 영역은 요구된 선택·입력·표시에 한정|
|대비|unverified|실제 렌더링/측정 미실행|
|키보드·보이는 초점|unverified|jsdom Enter/초점 복원은 통과, 실제 보이는 초점 미확인|
|모션 줄이기|unverified|새 컨트롤 CSS 제공, 실제 미디어 환경 미실행|
|한국어 글꼴·keep-all|pass|기존 한글 폴백 유지, 새 표/타임라인/템플릿에 keep-all 적용|
|390px 가로 넘침|unverified|표/타임라인 자체 스크롤·템플릿 1열 CSS, 실제 화면 미확인|
|기존 토큰 보존|pass|공통 토큰 파일 변경 없음|
|학생 화면 종합|unverified|신규 터치 대상 48px·인쇄 CSS 검토, 실제 교실/인쇄 미확인|

7/14 applicable passed; fail 0, unverified 7, N/A 1. 시각 평가 6개 축은 모두 N/V. 실제 화면 검증이 남아 있으며 시각 검수를 통과했다고 주장하지 않는다.

## 제한

- 표현 필터는 코드 사전에 기반한 보조 검토 도구다. 문맥 판정이나 모든 우회 차단을 보장하지 않는다. 안전 합성어 예외는 제한된 목록이며 교사가 승인 또는 설정 변경으로 조정한다.
- 다른 배치와 병합한 이후의 통합 검사, 실제 브라우저/실기기 화면, 원격 Supabase·Cloudflare 실행은 이 배치에서 검증하지 않았다.
