# 답사 서재 (Field Archive Books)

건축 답사와 전시 관람 사진을 '책' 단위로 모으고, 건축·전시 전용 단어로 자동 분류·검색하며,
고른 사진을 카탈로그 PDF로 내보내는 개인 아카이브 도구입니다. 맥에서 내 컴퓨터만으로 돌아갑니다.

> 지금은 **0단계(뼈대)와 1-1단계(어휘 사전)**까지 만들어져 있습니다. 화면은 아직 없습니다.

---

## 처음 설치 (맥, 한 번만)

1. **Node 설치:** https://nodejs.org 에서 **LTS** 버튼을 눌러 받은 설치 파일(.pkg)을 실행합니다.
   설치 후 터미널을 새로 열고 `node -v` 를 입력했을 때 `v22` 이상이 나오면 됩니다.
2. **Ollama 준비:** Ollama 앱을 실행해 두고, 모델이 없다면 `ollama pull qwen3-vl:2b` 를 실행합니다.
3. **이 폴더에서 부품 설치:**

   ```bash
   cd field-archive
   npm install
   ```

4. **설정표 만들기 (선택):** 기본값 그대로 쓴다면 건너뛰어도 됩니다.

   ```bash
   cp .env.example .env
   ```

## 자주 쓰는 명령

| 명령 | 하는 일 |
|---|---|
| `npm run doctor` | 자가진단. Node, data 폴더, Ollama 연결, 모델, HEIC 변환 도구를 점검하고 문제마다 해결 방법을 알려 줍니다 |
| `npm test` | 자동 시험 전체 실행 |
| `npm run typecheck` | 코드 문법·타입 검사 |

## 내 데이터는 어디에 있나요?

모든 사진, 데이터베이스, 어휘 사전은 **`field-archive/data/` 한 폴더**에 저장됩니다.
이 폴더만 복사하면 통째로 백업되고, 다른 맥에 붙여 넣으면 그대로 이어서 쓸 수 있습니다.
개인 사진이 들어 있으므로 저장소(git)에는 올라가지 않습니다.

```
data/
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

## 폴더 구성

```
src/server/config.ts         설정표(.env) 읽기, 잘못된 값은 한국어로 안내
src/server/data-dir.ts       data 폴더 자동 생성
src/server/vocab/seed.json   처음 단어장
src/server/vocab/vocabulary.ts  단어장 관리 (같은 말 모으기, 태그 정리, 단어 추가)
scripts/doctor.ts            npm run doctor
tests/unit/                  자동 시험
```
