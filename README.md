# K&P 수학입시학원 with KST

KST(K&P System for Teaching)는 K&P 수학입시학원에서 사용하는 학생·강사·마스터용 웹 시스템입니다. 정적 HTML/CSS/JavaScript를 기반으로 GitHub Pages에서 제공하며, Firebase(Authentication·Realtime Database)와 Vercel 서버리스 API, 별도 Android 키오스크 앱(WebView)과 연동됩니다.

> **배포 주소:** [KST HUB](https://u2mkst.github.io/home/)
> **저장소:** [u2mkst/home](https://github.com/u2mkst/home) (이 저장소 — 웹 프론트엔드 + `backend/` 서버리스 API)
> **Android 앱 저장소:** [u2mkst/app](https://github.com/u2mkst/app)
> **백엔드 자세한 설명:** [`backend/README.md`](backend/README.md) — API 전체 목록, Firebase 규칙, 로그인 보안, 시험 순위, 요청 제한 등은 이쪽이 원본 문서다. 이 파일은 저장소 전체를 처음 보는 사람을 위한 지도 역할만 한다.

---

## 목차

- [서비스 구성](#서비스-구성)
- [학생 앱 — index.html](#학생-앱--indexhtml)
- [로그인 화면 — login.html](#로그인-화면--loginhtml)
- [선생님 페이지 — admin.html](#선생님-페이지--adminhtml)
- [마스터(총관리자) 콘솔 — master.html](#마스터총관리자-콘솔--masterhtml)
- [약관·동의 — consent.html / terms.html / privacy.html](#약관동의--consenthtml--termshtml--privacyhtml)
- [kst.html — 관리 화면 바로가기 허브](#ksthtml--관리-화면-바로가기-허브)
- [학생별 대화(채팅) 시스템](#학생별-대화채팅-시스템)
- [기술 스택](#기술-스택)
- [저장소 구조](#저장소-구조)
- [디자인 시스템](#디자인-시스템)
- [백엔드 API 요약](#백엔드-api-요약)
- [로그인 보안 요약](#로그인-보안-요약)
- [Android 키오스크 앱](#android-키오스크-앱)
- [배포 및 릴리스](#배포-및-릴리스)
- [테스트](#테스트)
- [담당 선생님 명단 바꾸기](#담당-선생님-명단-바꾸기)
- [보안 및 개발 유의사항](#보안-및-개발-유의사항)

## 서비스 구성

| 파일 | 역할 | 접근 대상 |
|---|---|---|
| `login.html` | 로그인·회원가입 진입점. 학원 소식 카드, 학년별 시험 순위 패널(노션 연동) | 모든 사용자 |
| `index.html` | 학생용 메인 앱: 홈(시계·날씨·D-Day), 마이페이지, 출석, 시간표, 오늘의 문제, 학생↔선생님 대화, 로또, 랭킹, 업적 | 로그인한 학생 |
| `consent.html` | 필수 이용약관·개인정보 처리방침 동의 화면. 동의 전에는 모든 인증 API가 막힌다 | 로그인했지만 아직 동의 안 한 학생 |
| `terms.html` / `privacy.html` | 이용약관·개인정보 처리방침 전문(정적 문서) | 모든 사용자 |
| `admin.html` | 선생님 페이지(토스 스타일로 리뉴얼 완료): 한 화면에 한 가지씩 묻는 로그인, 첫 사용 가이드, 학생별 대화방(채팅), 공지·자막 방송, PWA 설치 | 강사·직원 |
| `master.html` | 총관리자 콘솔(디자인 리뉴얼 완료, `admin.html`과 같은 토스 스타일 토큰 사용): 점검 모드, 공지·전광판·학원 소식, 컴시간 등록, 알림 수신함, 학생 관리, 로그인 잠금·옛 계정 보호·관리자 비밀번호, 시스템 상태, 태블릿 허용 사이트, 로또·랭킹, DB 탐색기 | 허용된 최상위 관리자(마스터) 1명 |
| `kst.html` | 관리 화면 바로가기 허브(APK 다운로드, admin.html·master.html 링크). 로그인/홈 화면에서 숨은 동작(로고·시계 5번 연속 클릭)으로 진입 | 허용된 관리자 |
| `kst.apk` | 키오스크용 Android WebView 앱 설치 파일(앱 저장소 릴리스 시 자동 갱신) | 학원 태블릿 |
| `offline.html` · `sw.js` | 인터넷이 끊겼을 때 흰 화면·공룡 대신 "다시 시도" 안내 화면을 보여 주는 오프라인 화면과 서비스 워커(페이지 이동 요청만 처리, 푸시 없음) | 모든 사용자 |
| `start.html` | **태블릿 앱의 새 탭/홈 화면**(Android 앱 `MainActivity.java`의 `START_URL`). K&P 홈·매쓰플랫·유투엠·나이스로 가는 바로가기 타일 | 학원 태블릿 |

## 학생 앱 — `index.html`
- Firebase Authentication 로그인, 서버 PIN 검증 로그인(`/api/student-login`) 및 U2M 계정 연동
- 출석 체크와 월별 누적 출석 기록, 랭킹용 공개 집계(`public_attendance_counts`)
- NEIS 및 컴시간 데이터를 이용한 학교 시간표 조회
- NEIS 학사일정 기반 D-Day 표시(수능 외에 학교별 중간·기말 등도 감지)
- 학년별 오늘의 문제 및 마우스·터치·스타일러스용 풀이 패드
- 로또 번호 예측 게임과 적중 기록, 업적 배지
- 누적 출석·문제 풀이·게임 기록에 따른 업적 배지와 랭킹(이름이 어긋나면 "학생"으로 표시되는 문제는 마스터의 "이름 동기화 점검"으로 고친다)
- 선생님 공지 및 메시지 수신(옛 방식), 또는 **학생별 대화방**(새 방식, 아래 참고)
- 사용자 계정에 저장되는 다크 모드
- 🔧 **숨은 동작**: 홈 화면 시계를 1.5초 안에 5번 누르면 `kst.html`(관리 화면 바로가기)로 이동한다(로그인 화면 로고도 같은 동작).

## 로그인 화면 — `login.html`
- 🎉 **학원 소식 카드**: 마스터 페이지(공지 & 전광판 → 🎉 학원 소식)에서 올린 축하·안내(글 120자, 아이콘, 시작·종료일)가 로그인 카드 위에 뜬다. 기간 안의 소식만 보이고 여러 개면 6초마다 넘어가며 누르면 다음 소식으로 간다. 소식이 없으면 카드가 숨는다. Firebase `academyNews`(로그인 전에도 읽기 가능, 쓰기는 마스터만)를 쓰므로 **학생 개인정보는 쓰지 않는다.**
- 📊 **시험 순위 패널**: 왼쪽에 항상 열려 있는 패널(900px 이상 화면)이 노션 공개 페이지에서 학년별 가장 최근 시험 순위를 보여 준다. 같은 학년·같은 날 시험이 여러 개(실력별로 나눠 본 경우)면 탭을 나누지 않고 한 순위로 합치고, 줄마다 어느 시험을 봤는지 점수 아래에 표시한다. 자세한 규칙은 `backend/README.md`의 "시험 순위" 참고.
- 🔧 로고를 1.5초 안에 5번 누르면 `kst.html`로 이동(관리자용 숨은 동작).

## 선생님 페이지 — `admin.html`
토스 스타일로 전체 리뉴얼했다(스타일 `css/admin-renewal.css` + 공통 토큰 `css/tokens.css`/`css/components.css`, 가이드 엔진 `js/admin-guide.js`).
- 한 화면에 한 가지씩 묻는 로그인(선생님 선택 → 비밀번호), 첫 사용 가이드(화면을 짚어 주며 안내)
- **학생별 대화방(새 대화 시스템)**: 마스터가 스위치를 켜면 옛 방식(쪽지함) 대신 카카오톡 같은 대화방 화면(`js/chat-teacher.js`)으로 바뀐다 — 학생 목록(검색·필터), 읽음 표시, 사진 첨부, 자주 쓰는 답변, 새 메시지 소리·바탕화면 알림. 자세한 구조는 아래 "학생별 대화(채팅) 시스템" 참고.
- 공지(태블릿 중앙 팝업)·자막(하단 흐르는 문구) 방송
- **설치형 앱(PWA)**: `admin.webmanifest` + 아이콘으로 크롬/엣지에서 앱으로 설치 가능(학원 Windows PC). 안 읽은 대화 수가 앱 아이콘 배지·창 제목에 보인다. 알림은 창이 열려 있어야 동작(최소화는 되지만 닫으면 안 됨).

## 마스터(총관리자) 콘솔 — `master.html`
허용된 이메일(UID) 1명만 접근 가능. 2026-12에 전체 디자인을 `admin.html`과 같은 토스 스타일 토큰으로 다시 썼고(예전 유리질감 스타일 제거), 사이드바 위에 **"설정 찾기" 검색창**을 추가해 메뉴 이름뿐 아니라 그 안 카드 제목으로도 원하는 설정을 바로 찾을 수 있다.

주요 메뉴:
- **점검 모드**: 학생 화면 전체를 점검 안내로 가리는 스위치, 매쓰플랫 학습 현황 카드 on/off
- **공지 & 전광판**: 즉시 팝업·전광판 문구, 예약 공지, 🎉 학원 소식(로그인 화면 카드, 마스터 전용)
- **컴시간 등록**: NEIS 학교명과 컴시간 검색용 이름이 다를 때 매핑 등록
- **알림 수신함**: 학생 문의(`suggestions`) 확인
- **학생 관리**: PIN 초기화·계정 정지/해제·출석 보정·삭제, CSV 내보내기, 담당 선생님 바꾸기(학생·메시지·대화방 일괄 이전), 새 대화 시스템 켜기/이전, 오래된 대화 사진 정리
- **로그인 잠금**: PIN 잠금 목록 풀기, 🛡️ **옛 학생 계정 일괄 보호**(Firebase 비밀번호가 `"00"+PIN`인 옛 계정을 서버 PIN 검증 방식으로 전환), 🔑 관리자·마스터 비밀번호 변경, 🏷️ 순위 화면 이름 동기화 점검·수정
- **시스템 상태**: 필수 환경변수 설정 여부
- **태블릿 허용 사이트**: 학원 태블릿 앱이 열 수 있는 사이트 목록 편집(서버 저장)
- **로또·랭킹**: 당첨번호 수동 입력, 참여·적중 분포, 랭킹(예측) 초기화
- **DB 탐색기**: Firebase Realtime Database 전체를 트리로 탐색(암호문은 복호화해서 함께 보여 줌)

## 약관·동의 — `consent.html` / `terms.html` / `privacy.html`
2026-12에 추가된 필수 동의 절차. 로그인한 학생이 현재 버전의 이용약관·개인정보 처리방침에 동의하지 않으면 `consent.html`로 보내지고, **동의 전에는 `encrypt`/`decrypt`/`attendance`/`lotto`/`account`(탈퇴 제외)/`health` 등 거의 모든 인증 API가 서버에서 막힌다**(`backend/lib/firebaseAdmin.js`의 `requireAuth`가 기본으로 강제, `backend/lib/consent.js`의 `TERMS_VERSION`/`PRIVACY_VERSION`과 비교). 관리자·마스터 계정은 이 검사에서 제외된다. 자세한 동작과 테스트는 `backend/README.md` 참고.

## `kst.html` — 관리 화면 바로가기 허브
APK 다운로드 버튼과 `admin.html`/`master.html` 바로가기 버튼이 있는 정적 페이지. 자체 로그인 검사는 없고(두 링크 각각이 자기 로그인을 요구), 학생 화면(로그인 화면 로고 또는 홈 화면 시계를 1.5초 안에 5번 클릭)에서만 연결되는 "숨은 입구"다.

## 학생별 대화(채팅) 시스템
학생과 선생님의 대화를 **학생마다 대화방 하나**로 재설계한 구조. 마스터 화면의 스위치(`siteSettings/chatV2/enabled`)로 켜고 끄며, 꺼져 있으면 옛 방식(쪽지함, `messages`/`student_messages`)이 그대로 동작한다 — 데이터는 지우지 않으므로 언제든 되돌릴 수 있다. Firebase 데이터 구조, 사진 저장·정리, PWA, 복호화 권한 등 세부 설계는 **`backend/README.md`의 "새 대화(학생별 대화방)" 절**에 전부 있다.

## 기술 스택

| 영역 | 사용 기술 |
|---|---|
| 프론트엔드 | HTML, CSS, JavaScript — 별도 빌드 도구 없이 동작 |
| 인증 및 데이터 | Firebase Authentication, Firebase Realtime Database |
| 서버 API | Vercel Serverless Functions (Node.js), Hobby 플랜 12개 함수 제한 때문에 관련 기능을 `action` 분기로 묶어 둠 |
| 학교 정보 | NEIS Open API, 컴시간 시간표(외부 render.com 프록시 경유), 기상청(KMA) 날씨 |
| 시험 순위 | 노션(Notion) 공개 페이지의 비공식 내부 API를 서버가 읽어 점수·정답률을 계산 |
| Android 앱 | Kotlin, Gradle, Android WebView — 별도 저장소(`u2mkst/app`) |
| 배포 자동화 | GitHub Pages, GitHub Actions, Vercel |

## 저장소 구조

```text
.
├── login.html               # 로그인·회원가입, 학원 소식 카드, 시험 순위 패널
├── index.html                # 학생용 메인 앱
├── consent.html               # 필수 약관 동의 화면
├── terms.html / privacy.html  # 이용약관 / 개인정보 처리방침 전문
├── admin.html                 # 선생님 페이지(대화·공지·PWA)
├── master.html                # 총관리자 콘솔
├── kst.html                   # 관리 화면 바로가기 허브 + APK 다운로드
├── kst.apk                    # 자동 배포되는 Android 앱
├── offline.html / sw.js       # 오프라인 안내 화면 + 서비스 워커
├── start.html                 # 태블릿 앱 새 탭/홈 화면(바로가기 타일) — Android 앱의 START_URL
├── admin.webmanifest           # 선생님 페이지 PWA 매니페스트
├── VERSION                     # 웹 릴리스 버전
├── knplogo.png
├── assets/                     # 로고, PWA 아이콘 등
├── css/
│   ├── tokens.css              # 공통 색상·간격·모서리·그림자 토큰(--kst-*)
│   ├── components.css          # 공통 버튼 계층(.kst-btn-*) 및 기존 버튼 클래스 보정
│   ├── admin-renewal.css       # 선생님 페이지 토스 스타일(로그인 단계·가이드·탭)
│   └── chat.css                # 학생·선생님 공통 대화방 스타일
├── js/
│   ├── chat-common.js           # 대화방 공통 유틸(시간 표시·사진 압축·말풍선 등)
│   ├── chat-student.js          # 학생용 대화방 화면
│   ├── chat-teacher.js          # 선생님용 대화방 화면(목록·필터·템플릿·알림)
│   └── admin-guide.js           # 선생님 페이지 첫 사용 가이드(화면 짚어 주기) 엔진
├── backend/                    # Vercel 서버리스 API — 자세한 내용은 backend/README.md
│   ├── api/                    # neis·comcigan·weather(날씨+시험순위+태블릿사이트)·encrypt·decrypt·
│   │                            # student-login·register·account·admin·attendance·lotto·health
│   ├── lib/                    # aes·cors·firebaseAdmin·guard·quota·pin·adminLogin·authMigration·
│   │                            # teachers·adminUids·chatMigration·consent·notionPublic·examRanking·
│   │                            # tabletSites·cache·purge 등
│   ├── scripts/                 # 일회성/복구용 스크립트(backfill, 계정 이전, 관리자 비밀번호 복구)
│   ├── rules-test/              # Firebase 규칙·로그인 보안·화면 e2e 테스트(에뮬레이터 + Playwright)
│   ├── .env.example
│   └── vercel.json
└── .github/
    └── workflows/
        └── release.yml          # 웹 릴리스 자동 생성
```

> ⚠️ **`database.rules.json`(Firebase 보안 규칙)은 저장소에 없다.** 2026-12-02에 저장소 소유자가 공개 저장소에서 삭제했고, Firebase 콘솔에 게시된 규칙이 실제 기준이다. 과거 커밋에는 남아 있다. 규칙을 바꿔야 할 때는 이 대화(또는 작업 중인 AI)가 내용을 채팅으로 전달하면 사람이 Firebase 콘솔에 직접 붙여넣어 게시한다. 로컬 테스트는 `RULES_FILE=경로` 환경변수나 `backend/rules-test/database.rules.json`(git 무시되는 사본)을 쓴다.

## 디자인 시스템

공통 디자인 규칙은 `css/` 아래에서 관리합니다. `login.html`, `index.html`, `admin.html`, `master.html` 모두 `css/tokens.css` + `css/components.css`를 불러오고, 선생님 페이지는 추가로 `css/admin-renewal.css`(토스 스타일), 대화방이 있는 페이지(`index.html`, `admin.html`)는 `css/chat.css`를 불러옵니다.

### 공통 CSS

| 파일 | 담당 내용 |
|---|---|
| `css/tokens.css` | KST 파랑(`--kst-blue`), 텍스트·배경·테두리 색상, 모서리(`--kst-radius-*`), 그림자, 포커스 링 등 디자인 변수 |
| `css/components.css` | 공통 버튼 계층(`.kst-btn-*`), 상태별 색상, 기존 `.btn-block`/`.btn-purple` 등 레거시 버튼 클래스를 같은 색상으로 보정 |
| `css/admin-renewal.css` | 선생님 페이지 전용: 로그인 단계(`.tl-*`), 첫 사용 가이드(`.kg-*`), 방송 탭(`.tl-tabs`), 새 대화 켜짐 시 레이아웃 |
| `css/chat.css` | 학생·선생님 공용 대화방 UI(`.kc-*` 공통, `.kt-*` 선생님 전용) |

### 버튼 규칙

| 유형 | 클래스 | 용도 | 기본 스타일 |
|---|---|---|---|
| 기본 | `kst-btn kst-btn-primary` | 저장, 확인, 계속, 실행 | 파란색 배경 |
| 보조 | `kst-btn kst-btn-secondary` | 취소, 닫기, 뒤로 | 흰색 배경과 회색 테두리 |
| 위험 | `kst-btn kst-btn-danger` | 삭제, 제거 등 되돌리기 어려운 동작 | 연한 빨강, 빨간 테두리 |
| 최소 강조 | `kst-btn kst-btn-ghost` | 보조 링크나 가벼운 동작 | 투명 배경, 파란색 글자 |

예시:

```html
<button class="kst-btn kst-btn-primary">저장</button>
<button class="kst-btn kst-btn-secondary">취소</button>
<button class="kst-btn kst-btn-danger">삭제</button>
<button class="kst-btn kst-btn-ghost">자세히 보기</button>
```

**버튼 적용 원칙**
- 주요 완료 동작은 파란색, 취소·보조 동작은 흰색 테두리, 삭제·제거는 빨간색으로 구분합니다.
- 버튼의 색상은 실제 기능의 의미를 따라야 합니다. 단순히 눈에 띄게 하려고 삭제 버튼을 파란색으로 만들지 않습니다.
- 비활성 버튼은 `disabled` 속성을 사용하고, 키보드 포커스가 보이도록 유지합니다.
- 페이지별 기존 클래스(`.btn-block` 계열 등)는 `components.css`가 같은 색으로 매핑해 두었으니, 굳이 전부 `.kst-btn-*`으로 바꾸지 않아도 됩니다. 새로 만드는 화면만 `.kst-btn-*`을 바로 쓰면 됩니다.

### 테마와 수정 시 주의점
- 학생 페이지(`index.html`)는 `data-theme="dark"` 기반 다크 모드 동작을 유지해야 합니다.
- 페이지에서 이미 제공하는 CSS 변수를 우선 사용하고, 테마가 바뀌어도 유지되어야 하는 요소에 색상을 하드코딩하지 않습니다.
- 새 공통 규칙은 기존 페이지의 고유 레이아웃이나 컴포넌트 상태를 무조건 덮어쓰지 않도록 범위를 좁혀 작성합니다.
- CSS 변경 후 PC·모바일, 라이트·다크 모드, hover·focus·disabled 상태를 각각 확인합니다.

## 백엔드 API 요약

전체 목록과 요청 제한·보안 설계는 **[`backend/README.md`](backend/README.md)**에 있습니다. 가장 자주 건드리는 것만 요약:

| 엔드포인트 | 인증 | 설명 |
|---|---|---|
| `POST /api/student-login` | 없음(reCAPTCHA·락아웃·IP 한도) | 아이디+PIN 서버 검증 → Firebase 커스텀 토큰. `{admin:true}`면 관리자·마스터 로그인도 같은 엔드포인트 |
| `POST /api/register` | 없음(reCAPTCHA·IP 한도) | 학생 가입(계정 생성·암호화·DB 기록을 서버가 수행, 동의 기록도 같이 저장) |
| `POST /api/account` | ID 토큰 | `set-pin` / `delete` / `consent-status` / `consent-accept` |
| `POST /api/admin` | ID 토큰(마스터 UID만) | 학생·로그인잠금·태블릿사이트·채팅이전·로또 등 마스터 운영 도구 전부(`action`으로 분기) |
| `POST /api/encrypt`, `/api/decrypt` | ID 토큰 | AES 암복호화(복호화는 본인/검증된 이름/관리자만) |
| `POST /api/attendance`, `/api/lotto` | ID 토큰 | 출석 기록, 로또 예측 제출/조회 |
| `GET /api/neis`, `/api/comcigan`, `/api/weather` | 없음 | 학교정보·시간표·날씨 프록시. `?data=exam-ranking`(시험 순위), `?data=tablet-sites`(허용 사이트)도 여기 붙어 있음(Vercel 함수 12개 제한) |
| `GET /api/health` | 없음(상세는 마스터 토큰) | 서버 상태·환경변수 설정 여부 |

Vercel 프로젝트 환경 변수는 `backend/.env.example` 기준입니다(`AES_KEY`, `PIN_PEPPER`, `NEIS_API_KEY`, `KMA_API_KEY`, `FIREBASE_SERVICE_ACCOUNT`, `ALLOWED_ORIGIN`, `RECAPTCHA_SECRET`, 노션 관련 변수 등). **실제 키나 서비스 계정 정보를 README, 코드 또는 커밋에 입력하지 마세요.**

## 로그인 보안 요약

Firebase `signInWithPassword` 주소는 공개 웹 키만 있으면 서버를 거치지 않고 누구나 직접 두드릴 수 있어, **모든 계정의 Firebase 비밀번호를 아무도 모르는 무작위 값**으로 바꾸고 실제 로그인(PIN/비밀번호)은 서버가 해시로 검증한다. 계정별 잠금·IP별 한도·reCAPTCHA·옛 계정 일괄 보호까지 전체 설계는 `backend/README.md`의 "로그인 보안" 절 참고. 2026-12 보안 점검에서 학생 프로필 쓰기 제한, 토큰 폐기 즉시 반영 등을 추가로 고쳤다(같은 문서의 "보안 점검 기록" 절).

## Android 키오스크 앱

Android 앱은 별도 저장소 [`u2mkst/app`](https://github.com/u2mkst/app)에서 관리합니다. 패키지명은 `com.u2m.kp`이며, WebView로 웹 시스템을 표시하고 허용된 사이트 목록(`SiteAccessPolicy.java`, 서버의 "태블릿 허용 사이트"와 동기화)만 열 수 있게 제한합니다.

앱 저장소의 `main` 브랜치에 push하면 GitHub Actions가 릴리스용 APK를 빌드하고, 앱 저장소에 릴리스를 생성한 뒤 이 저장소의 `kst.apk`를 갱신하도록 구성되어 있습니다. 서명용 keystore는 GitHub Secrets로만 관리해야 합니다.

## 배포 및 릴리스

### 웹
- GitHub Pages는 이 저장소의 `main` 브랜치를 정적 사이트로 배포합니다.
- 개발 작업은 별도 브랜치에서 진행하고, 검토 후 PR을 통해(또는 직접 push) `main`에 반영합니다.
- 개발 브랜치의 변경은 `main`에 반영되기 전까지 공개 사이트에 자동 적용되지 않습니다.

### 오프라인 화면
- 각 페이지가 `sw.js`(서비스 워커)를 등록해서, **페이지를 열 때 인터넷이 안 되면(또는 8초 안에 응답이 없으면)** 브라우저 기본 오류 화면 대신 `offline.html`을 같은 주소에서 보여 줍니다. 연결이 돌아오면 버튼을 누르지 않아도(10초 간격 확인 · `online` 이벤트 · 화면 재점등 시) 원래 페이지로 돌아갑니다.
- 서비스 워커는 **페이지 이동 요청만** 처리하고 이미지·API·스크립트 등은 건드리지 않습니다. **푸시 알림은 구현돼 있지 않습니다**(선생님 PWA의 알림은 창이 열려 있을 때만 동작하는 일반 브라우저 알림입니다).
- **처음 한 번은 인터넷이 되는 상태로 열어야** 오프라인 화면이 기기에 저장됩니다(이후 접속부터 적용). 이미 저장된 안내 화면을 고치면 `sw.js`의 `VERSION`을 올려야 기기에 반영됩니다.
- 앱(WebView)에서 한 번도 열어 본 적 없는 상태로 인터넷이 없으면 서비스 워커가 아직 없으므로, 앱 쪽에서도 오류 화면을 직접 처리해야 합니다(Android 앱 저장소의 `MainActivity.java`가 이미 처리함).

### 백엔드
- `backend/`는 Vercel 프로젝트(`kst-backend`)와 연결되어 별도로 배포됩니다. `main`에 push되면 자동 배포됩니다.
- 필요한 환경 변수는 Vercel 프로젝트 설정에서 관리합니다.

### 버전
- 루트의 `VERSION` 파일에 웹 릴리스 버전을 기록합니다.
- `.github/workflows/release.yml`은 `main`에 push될 때 해당 버전을 읽어 GitHub Release를 생성하거나 갱신합니다.
- 릴리스 내역은 [GitHub Releases](https://github.com/u2mkst/home/releases)에서 확인할 수 있습니다.

## 테스트

백엔드(규칙·로그인 보안·시험 순위·화면 e2e) 테스트는 전부 `backend/` 아래에 있고, 실행 방법은 `backend/README.md` 각 절("검증")에 정리돼 있습니다. 요약:

```bash
cd backend/rules-test
npm install
npm test            # Firebase 규칙(에뮬레이터, Java 필요) — 110개
npm run test:auth   # 로그인 보안 + 새 대화 + 정책 동의 통합(에뮬레이터) — 123개
npm run test:e2e    # 실제 화면 + 실제 규칙 + Playwright — 학생/선생님/마스터/로그인 화면 e2e

cd ../..
node backend/lib/notionPublic.test.js   # 시험 순위 계산(가짜 fetch, 네트워크 불필요)
node backend/lib/chatMigration.test.js  # 옛 대화 → 새 대화방 변환
node backend/lib/quota.test.js          # 계정별 API 요청 제한
node backend/lib/tabletSites.test.js    # 태블릿 허용 사이트 저장·검사
```

규칙 테스트·e2e는 `database.rules.json`이 저장소에 없으므로 `RULES_FILE=경로`를 지정하거나, Firebase 콘솔의 현재 규칙을 `backend/rules-test/database.rules.json`(git 무시됨)으로 복사해 두고 실행해야 합니다.

## 담당 선생님 명단 바꾸기

선생님이 바뀌거나 추가되면 **네 곳**을 같이 고치고, 이미 저장된 데이터는 마스터 화면에서 옮긴다.
1. `backend/lib/teachers.js` — 서버가 인정하는 명단(가입 API 검증, 마스터 화면 선택지의 기준)
2. `login.html` — 가입 화면의 "담당 선생님 선택"
3. `index.html` — 학생 프로필의 "담당 선생님 선택"
4. `admin.html` — 선생님 페이지 로그인 목록(`TEACHER_NAMES`)

이름만 바꾸면 **예전 이름으로 저장된 학생·메시지·대화방**이 새 선생님 화면에 보이지 않는다. 마스터 화면 → 학생 관리 → **"👩‍🏫 선생님 바꾸기"**에서 예전 이름과 새 선생님을 골라 [몇 명인지 보기]로 확인한 뒤 [학생·메시지 옮기기]를 누른다(`students`·`public_students`·`messages`·새 대화방(`chatMeta`)의 `teacher` 값을 한 번에 이전, 여러 번 눌러도 안전). 선생님 페이지에 예전 이름으로 로그인이 남아 있던 기기는 자동으로 선생님을 다시 고르는 화면으로 돌아간다.

## 보안 및 개발 유의사항

- API 키, AES 키, Firebase 서비스 계정, Android 서명 키 등 민감 정보는 저장소에 커밋하지 않습니다.
- **Firebase 보안 규칙(`database.rules.json`)은 저장소에 없습니다.** 규칙을 바꿔야 하면 전체 내용을 사람에게 전달해 Firebase 콘솔에 직접 게시하도록 합니다(저장소/커밋에 다시 추가하지 않습니다).
- 인증·데이터베이스 규칙을 변경할 때는 학생·강사·마스터 권한을 각각 확인합니다.
- 2026-12부터 로그인한 학생의 거의 모든 인증 API는 **정책 동의**(`consent.html`)를 거쳐야 동작합니다 — 새 API를 추가할 때 `requireAuth(req)`를 기본값으로 쓰면 자동으로 이 제약이 걸립니다(동의 없이도 호출돼야 하면 `{ allowUnconsented: true }`를 명시).
- CSS 작업이라도 로그인, 모달, 로딩 화면, 반응형 레이아웃 및 다크 모드에 영향을 줄 수 있으므로 변경 후 주요 흐름을 점검합니다.
- 배포 전에는 변경 파일과 diff를 확인하고, 테스트를 돌린 뒤, 가능하면 실제 브라우저(PC·모바일)에서 검증합니다.
