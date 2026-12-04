# 답사 서재 (Field Archive Books)

건축 답사와 전시 관람 사진을 '책' 단위로 모으고, 건축·전시 전용 단어로 자동 분류·검색하며,
고른 사진을 카탈로그 PDF로 내보내는 개인 아카이브 도구입니다. 맥에서 내 컴퓨터만으로 돌아갑니다.

> 지금은 **0단계(뼈대), 1-1단계(어휘 사전), 1-2단계(사진 처리), 1-3단계(데이터베이스·검색), 1-4단계(AI 연결), 1-5단계(정확도·속도 시험)**까지 만들어져 있습니다. 화면은 아직 없습니다.

---

## 맥에서 처음 테스트하기 (순서대로)

1. 아래 **처음 설치** 1~4번 (Node 설치 → ZIP 받기 → Ollama 준비 → `npm install`)
2. 준비 상태 점검: `npm run doctor` — 모든 줄이 ✔ 인지 확인
3. 사진 처리 확인: `npm run photo:check ~/Desktop/세로사진.HEIC` — `data/tmp/photo-check/` 의 결과 사진이 똑바로 섰는지,
   촬영일·위치가 읽혔는지, 처리 시간이 몇 초인지
4. AI 한 장 시험: `npm run ai:try ~/Desktop/사진.HEIC` (전시 사진이면 끝에 `--전시`)
5. 정확도 시험
   - `data/eval/samples/건축/`, `data/eval/samples/전시/` 에 사진 5~20장 (전시는 캡션·서문 사진 포함)
   - `npm run eval:init` → 정답지 생성 (채우는 건 나중에 해도 됨)
   - `npm run eval:ai` → 요약표·비교표 확인, `open data/eval/reports/latest.html` 로 사진과 함께 보기
6. 결과 공유: 터미널의 요약표와 `latest.html` 화면을 보내 주시면 모델·설정을 함께 정합니다

## 처음 설치 (맥, 한 번만)

맥에 새로 설치하는 프로그램은 **Node.js 하나뿐**입니다.
나머지 부품(사진 변환 엔진 등)은 모두 이 `field-archive/` 폴더 안의 `node_modules/` 에만 들어가고,
맥의 다른 곳에는 아무것도 설치하지 않습니다.
(Ollama 는 이미 쓰고 계신 것을 그대로 사용합니다. 사진 HEIC 변환에 쓰는 `sips` 는 맥에 원래 들어 있는 도구입니다.)

1. **Node 설치:** https://nodejs.org 에서 **LTS** 버튼을 눌러 받은 설치 파일(.pkg)을 실행합니다.
   설치 후 터미널을 새로 열고 `node -v` 를 입력했을 때 `v22` 이상이 나오면 됩니다.
2. **코드 받기:** GitHub 저장소 페이지에서 브랜치를 고른 뒤 **Code → Download ZIP** 으로 받아 압축을 풉니다.
   (`git clone` 을 쓰면 맥이 개발자 도구 설치를 요구할 수 있으니, 추가 설치를 피하려면 ZIP 이 간단합니다.)
3. **Ollama 준비:** Ollama 앱을 실행해 두고, 모델이 없다면 `ollama pull qwen3-vl:2b` 를 실행합니다.
4. **이 폴더에서 부품 설치:**

   ```bash
   cd field-archive
   npm install
   ```

5. **설정표 만들기 (선택):** 기본값 그대로 쓴다면 건너뛰어도 됩니다.

   ```bash
   cp .env.example .env
   ```

## 자주 쓰는 명령

| 명령 | 하는 일 |
|---|---|
| `npm run doctor` | 자가진단. Node, data 폴더, Ollama 연결, 모델, HEIC 변환 도구를 점검하고 문제마다 해결 방법을 알려 줍니다 |
| `npm run photo:check ~/Desktop/IMG_1234.HEIC` | 사진 처리 확인. 촬영일·위치·회전·용량 변화·대표 색·처리 시간을 보여 주고, 변환된 사진을 `data/tmp/photo-check/` 에 저장합니다 (여러 장이나 폴더도 가능, 서재에 등록되지는 않음) |
| `npm run ai:try ~/Desktop/IMG_1234.HEIC` | AI 분석 시험. 사진 한 장을 Ollama 로 분석해 분야·제목·태그·설명·사진 속 글자와 걸린 시간을 보여 줍니다. `--전시` (전시 지시문·1280px), `--model qwen3-vl:2b-instruct` (다른 모델), `--free-tags` (태그를 단어장으로 막지 않기) |
| `npm run eval:init` | 정확도 시험용 정답지(`data/eval/expected.csv`)를 만들거나 새 사진 줄을 추가합니다 |
| `npm run eval:ai` | 정확도·속도 시험. 시험 사진을 4가지 조합으로 분석해 요약표와 사진별 비교표를 보여 주고, 사진과 함께 보는 보고서를 저장합니다. `--sizes` (전시 1024px 비교 추가), `--limit 5` (앞 5장만), `--models a,b` (모델 지정) |
| `npm test` | 자동 시험 전체 실행 |
| `npm run typecheck` | 코드 문법·타입 검사 |

## 내 데이터는 어디에 있나요?

모든 사진, 데이터베이스, 어휘 사전은 **`field-archive/data/` 한 폴더**에 저장됩니다.
이 폴더만 복사하면 통째로 백업되고, 다른 맥에 붙여 넣으면 그대로 이어서 쓸 수 있습니다.
개인 사진이 들어 있으므로 저장소(git)에는 올라가지 않습니다.

```
data/
  archive.sqlite    데이터베이스 (책·사진 기록, 검색 색인). Node 에 들어 있는 SQLite 를 써서 추가 설치 없음
  vocabulary.json   어휘 사전 (처음 실행 때 자동 생성, 화면에서 단어 추가 시 갱신)
  images/ thumbs/   변환된 사진과 썸네일
  exports/          만든 PDF
  eval/             정확도 시험용 사진과 결과
  demo-snapshot/    시연용 복원 지점
  tmp/              업로드 중 임시 파일
```

## 어휘 사전

- 처음 단어장은 `src/server/vocab/seed.json` 에 있습니다. 건축 53개, 전시 37개, 동의어 8묶음 24개입니다.
- AI가 고른 단어는 비교할 때 띄어쓰기·가운뎃점·대소문자 차이를 무시합니다.
  `콘크리트벽` → `노출콘크리트`, `영상 미디어` → `영상·미디어`처럼 표준 단어로 모읍니다.
- 단어장에 없는 단어는 보조 태그(최대 2개)로 남습니다. 표준 태그는 최대 7개이며, 3개 미만이어도 억지로 채우지 않습니다.
- 화면에서 새로 추가한 단어는 해당 분야(건축/전시)의 "사용자 추가" 묶음에 저장됩니다.

## 사진 처리

사진 한 장을 받으면 AI 분석과 상관없이 바로 아래를 처리합니다.

- **종류 확인:** 확장자가 아니라 파일 내용으로 판별합니다. JPG·PNG·WebP·HEIC·HEIF 를 받고,
  동영상(.MOV·라이브 포토)·편집 기록(.AAE) 등은 건너뛰고 "3개 건너뜀(동영상 2, …)"처럼 알려 줍니다.
- **HEIC 풀기:** 맥에서는 맥 내장 `sips` 를 쓰고, 실패하면 폴더 안의 예비 해독기로 넘어갑니다.
- **바로 세우기:** 회전 정보 8가지를 실제 그림에 적용합니다. 아이폰 HEIC 처럼 회전 정보가 두 군데 적힌 사진도 한 번만 돌립니다.
- **저장:** 긴 변 2560px WebP 저장본과 480px 썸네일. 작은 사진은 키우지 않습니다.
  원본 파일은 보관하지 않으며, 저장본에는 위치·기종 정보를 넣지 않습니다 (정보는 데이터베이스에만 보관).
- **사진 지문:** 같은 사진을 다시 올리면 무거운 처리 전에 바로 건너뜁니다.
- **대표 색 3개:** AI 없이 색을 세 무리로 나눠 색과 비율을 냅니다.

## 책·사진 저장과 검색

- 사진은 ① 파일을 먼저 쓰고 ② 기록을 남깁니다. ②가 실패하면 ①의 파일도 지워 짝 잃은 파일이 남지 않습니다.
- 이미 있는 사진은 어느 책이든 다시 저장하지 않고 "이미 '경복궁 / 2026.03' 책에 있음"이라고 알려 줍니다.
- 책을 지우면 그 안의 사진(기록과 파일)도 함께 지워집니다.
- **검색:** `콘크리트` 를 입력하면
  1. 단어장으로 표준 태그 `노출콘크리트` 를 찾아 그 태그가 붙은 사진 (가장 먼저 보여 줌)
  2. 사진 제목·책 이름에 그 말이 들어 있는 사진
  3. 설명·사진 속 글자(OCR)·보조 태그에 들어 있는 사진
  순서로 모으고, 같은 순위 안에서는 최근 촬영 순입니다. 여러 단어는 모두 맞는 사진만 찾습니다.
- 태그 겹쳐 찾기(`노출콘크리트` + `자연광`), 분야(건축/전시), 책 필터를 함께 쓸 수 있습니다.
- 사진 5,000장 기준으로 검색 한 번에 0.02초 안쪽입니다.

## AI 분석 (Ollama)

- 내 맥의 Ollama(`qwen3-vl:2b`)에 직접 요청합니다. 외부 유료 AI 로 자동으로 넘어가지 않습니다.
- 책 분야에 따라 지시문이 다릅니다.
  - **건축:** 공간 → 재료 → 구조 → 빛 순서로 보고, 사진에 글자로 보이지 않는 건물명·주소는 추측하지 않습니다.
  - **전시:** 사진 속 글자(서문·캡션·연표)를 가장 먼저 정확히 옮기고, 작가·작품명·연도는 글자로 읽힌 경우에만 씁니다.
- 사진은 건축 책 1024px, 전시 책 1280px 로 줄여 보냅니다. 생각 모드는 끄고, 답의 무작위성은 낮게(0.2) 둡니다.
- 답 양식을 함께 보내, 표준 태그는 단어장 단어만 고를 수 있습니다. 답이 깨져 오면 한 번 더 묻습니다.
- 오류는 `Ollama 미실행` · `모델 미설치` · `시간 초과` · `답 양식 오류` 로 나눠 기록합니다.

## 정확도·속도 시험 (`npm run eval:ai`)

- 시험 사진: `data/eval/samples/` (하위 폴더 `건축`·`전시` 로 나누면 분야가 자동으로 채워짐)
- 정답지: `data/eval/expected.csv` — Numbers·엑셀로 열어 `분야 / 정답 태그 / 사진 속 글자 / 메모` 를 적습니다.
  **비워 둬도 시험은 돌아가며**, 빈칸 항목은 점수에서만 빠지고 비교표는 그대로 볼 수 있습니다.
- 기본 4조합: `qwen3-vl:2b` / `qwen3-vl:2b-instruct` × 태그를 단어장으로 막기 / 자유
- 조합마다 예열한 뒤 한 장씩 분석하고, 다음을 표로 보여 줍니다.
  평균·최대 시간, 예열 시간, 분야 정답률, 태그 정확(붙인 태그 중 맞은 비율)·태그 찾음(정답 중 찾아낸 비율),
  사진 속 글자 일치율, 실패·답 양식 오류 수
- 합격 기준(✔/✘): 평균 10초 이하 · 분야 90% · 태그 정확 70% · 글자 일치 80% 이상
- 보고서: `data/eval/reports/날짜시각.html` (사진 썸네일과 함께 조합별 결과를 나란히, 정답과 맞은 태그는 다홍색) + `.json`

**내 사진으로 시험하기:** `tests/fixtures/local/` 폴더에 사진을 넣고 `npm test` 를 실행하면 그 사진들로도 시험합니다.
이 폴더는 저장소에 올라가지 않습니다.

## 폴더 구성

```
src/server/config.ts         설정표(.env) 읽기, 잘못된 값은 한국어로 안내
src/server/data-dir.ts       data 폴더 자동 생성
src/server/vocab/seed.json   처음 단어장
src/server/vocab/vocabulary.ts  단어장 관리 (같은 말 모으기, 태그 정리, 단어 추가)
src/server/eval/             정확도·속도 시험 (정답지, 점수 계산, 실행, 보고서)
src/server/ai/               AI 연결 (지시문 prompts/, 답 양식, Ollama 연결, 답 정리, 오류 구분)
src/server/db/               데이터베이스 (설계도 migrations/, 책·사진·검색 repo/)
src/server/ingest/           사진 들여오기 (처리 → 저장, 중복·건너뜀 결과 정리)
src/server/images/           사진 처리 (종류 확인, HEIC 풀기, 사진 정보, 바로 세우기·저장, 대표 색, 지문)
scripts/doctor.ts            npm run doctor
scripts/photo-check.ts       npm run photo:check
scripts/ai-try.ts            npm run ai:try
scripts/eval-init.ts         npm run eval:init
scripts/eval-ai.ts           npm run eval:ai
tests/unit/                  자동 시험
tests/fixtures/heic/         시험용 합성 HEIC (개인 사진 아님, make-fixtures.py 로 생성)
tests/fixtures/local/        내 사진 시험용 (저장소에 올라가지 않음)
```

---

## 깨끗하게 삭제하는 방법 (맥)

> ⚠️ **먼저 백업:** 지운 파일은 되살릴 수 없습니다. 사진과 기록을 남기고 싶다면
> `field-archive/data/` 폴더를 외장 디스크나 다른 위치에 먼저 복사해 두세요.

아래 순서대로, 필요한 단계만 하면 됩니다.

### 1. 프로젝트 폴더 (이 프로그램 전체)

프로젝트 폴더(`Ai-` 또는 내려받은 ZIP 을 푼 폴더)를 Finder 에서 **휴지통으로 옮기고 휴지통을 비우면** 끝납니다.
사진·데이터베이스·어휘 사전(`data/`)과 부품(`node_modules/`)이 모두 이 폴더 안에만 있으므로,
이것만으로 이 프로그램이 맥에 남긴 것은 사라집니다.

### 2. Node.js (다른 곳에 쓰지 않는다면)

nodejs.org 설치 파일에는 별도 제거 프로그램이 없어서 터미널로 지웁니다. 맥 로그인 암호를 물어봅니다.
먼저 설치 기록 이름을 확인합니다 (보통 `org.nodejs.node.pkg` 가 나옵니다).

```bash
pkgutil --pkgs | grep -i node
```

Node 본체와 부속 파일을 지웁니다.

```bash
sudo rm -rf /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/lib/node_modules /usr/local/include/node /usr/local/share/doc/node /usr/local/share/man/man1/node.1
```

npm 이 내 계정에 남긴 임시 보관함을 지웁니다.

```bash
rm -rf ~/.npm ~/.node_repl_history
```

설치 기록을 지웁니다 (첫 명령에서 나온 이름을 그대로 넣으세요).

```bash
sudo pkgutil --forget org.nodejs.node.pkg
```

터미널을 새로 열고 `node -v` 를 입력했을 때 `command not found` 가 나오면 삭제 완료입니다.

### 3. Ollama 모델 (이 프로젝트용 모델만)

Ollama 는 이 프로젝트 이전부터 쓰던 프로그램이므로, 이 프로젝트 때문에 받은 **모델만** 지우는 것을 권합니다.
모델 하나당 약 2GB 를 돌려받습니다.

```bash
ollama rm qwen3-vl:2b qwen3-vl:2b-instruct
```

### 4. Ollama 자체 (더 이상 쓰지 않는다면)

메뉴 막대의 Ollama 아이콘에서 **Quit Ollama** 로 끈 뒤, 응용 프로그램 폴더의 **Ollama** 를 휴지통으로 옮깁니다.
그다음 받은 모델 전체와 설정을 지웁니다.

```bash
rm -rf ~/.ollama
```

터미널용 `ollama` 명령 연결이 남아 있다면 지웁니다 (없으면 아무 일도 일어나지 않습니다).

```bash
sudo rm -f /usr/local/bin/ollama
```

남은 앱 설정·임시 파일이 있다면 지웁니다 (없으면 아무 일도 일어나지 않습니다).

```bash
rm -rf ~/Library/Application\ Support/Ollama ~/Library/Caches/com.electron.ollama ~/Library/Saved\ Application\ State/com.electron.ollama.savedState
```

### 5. 그 밖에

- 이 프로그램은 맥의 다른 위치에 설정 파일이나 자동 실행 항목을 만들지 않습니다.
- 카카오 지도 키를 발급받았다면 카카오 개발자 사이트에서 앱을 삭제하면 됩니다.
- 코드를 `git clone` 으로 받으면서 맥이 **개발자 도구(Command Line Tools)** 를 설치했고 다른 곳에 쓰지 않는다면,
  아래 명령으로 지울 수 있습니다.

  ```bash
  sudo rm -rf /Library/Developer/CommandLineTools
  ```
