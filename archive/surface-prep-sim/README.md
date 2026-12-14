# 표면처리 시뮬레이터 (surface-prep-sim)

강판 용접부 작업면을 PBR 타일로 만든 높이장(height field) 위에서, G1 탈지부터 해머·스크레이퍼·와이어 브러시·니들 스케일러·그라인더·블라스팅까지 직접 가공하거나 자동 실행으로 볼 수 있는 3D 화면.

- 출처: 아티팩트 https://claude.ai/artifact/5m89Ja1AMMYhJgPSrGQtZf (버전 1796865807-9b9e)의 파일을 그대로 옮김. 아티팩트 실행기가 끼워 넣은 `<!-- frame-runtime -->` 블록만 `index.html`에서 뺐다.
- 파일: `index.html` (화면·입력) · `surface.js` (높이장·결함 상태) · `tools.js` (도구 형상·결함×도구 표) · `g1.js` (G1 오염층·탈지) · `auto.js` (자동 공정) · `fx.js` (불꽃·가루) · `render.js` (three.js 렌더) · `bead_data.js` (비드 형상 데이터)
- 외부 라이브러리: three.js r128 (cdnjs, 인터넷 필요)

## 실행

텍스처를 `fetch`/`Image`로 읽으므로 파일 더블클릭이 아니라 http 서버로 연다.

```
cd archive/surface-prep-sim
python -m http.server 8000
```

브라우저에서 http://localhost:8000 을 연다.

## 아직 없는 파일 (텍스처 6개)

`surface.js`가 아래 6개 jpg를 같은 폴더에서 읽는데, 아티팩트에서 가져오지 못해 이 폴더에 없다. 없으면 화면이 "오류: … 텍스처" 문구에서 멈춘다.

- `hull_steel_color.jpg`, `hull_steel_height.jpg`, `hull_steel_rough.jpg`
- `hull_rust_color.jpg`, `hull_rust_height.jpg`, `hull_rust_rough.jpg`

원본 jpg를 이 폴더에 넣으면 바로 동작한다.
