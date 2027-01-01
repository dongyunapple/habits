# Tablet Dashboard Implementation Plan

> Execution: inline (superpowers:executing-plans). The user asked to plan and then build.

**Goal:** 태블릿에서 보기 전용 대시보드 + 폰 타이머 실시간 표시.
**Architecture:** index.html 안의 태블릿 모드. Firestore 읽기 전용 구독. 폰은 `app/live` 에 타이머·시간표 수동 배치를 올린다.
**Tech Stack:** 단일 index.html, Firebase 10.14.1, Open-Meteo, Playwright(검증, Firebase 는 가짜 모듈).
**Spec:** docs/superpowers/specs/2027-01-01-tablet-dashboard-design.md

## Global Constraints
- 태블릿 모드는 `users/*` 에 아무것도 쓰지 않는다.
- 일반 모드의 동작은 live 올리기 외에 바뀌지 않는다.
- 화면 글은 한국어 존댓말(기존 말투).

## Review Focus
- 타이머를 쓴 적 없는 기기가 live 를 올려 다른 기기의 타이머를 지우면 안 된다.
- `app/live` 권한 거부 시에도 나머지 화면은 나온다.
- 날씨 실패/오프라인 시 마지막 내용 유지.
- 12시간 넘은 타이머는 숨김.
- 데이터가 비어 있어도 오류 없이 빈 안내가 나온다.

### Task 1: 폰에서 live 올리기
**Files:** Modify `index.html`; Test `tests/dashboard.test.js`
**Produces:** `users/{uid}/app/live` = `{devices:{[deviceId]:{at:number, timer:null|{name,start,acc,paused,spent,est}, man:{days}, skip:object|null}}}`; `livePublish(): Promise<void>`
- [ ] 실패하는 테스트: 타이머 없으면 쓰기 0회 / `timerStart` 후 live 에 name·start / `timerCommit` 후 timer:null
- [ ] 구현: 2초 간격, 서명이 바뀔 때만 `setDoc(..., {merge:true})`
- [ ] 통과 확인, 커밋

### Task 2: 태블릿 모드
**Files:** Modify `index.html`, `README` 없음; Test `tests/dashboard.test.js`
**Consumes:** Task 1 live 형식.
**Produces:** `DASH` 플래그(`?tablet` 또는 localStorage `habit-tracker-dash`), `startDash()`, `dashRender()`, `dashTimer(live, now)`
- [ ] 실패하는 테스트: 쓰기 0회 / 3쪽에 데이터 표시 / 타이머 큰 화면 표시·정지 시 사라짐 / 12시간 초과 숨김 / live 거부·빈 데이터 / 날씨 실패
- [ ] 구현: `save()` 차단, 수동 배치는 live 에서 읽기, scroll-snap 3쪽, Wake Lock, 설정에 버튼, 나가기 버튼
- [ ] 통과 확인, 가로·세로 스크린샷, VERSION 6.0.0, 커밋, push
