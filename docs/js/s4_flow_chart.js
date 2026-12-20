/* 보호도장 FLOW_MMD의 발표용 세로 배치. 분기와 재검사 경로는 노드에 직접 연결한다. */
window.buildS4FlowChart = function (root) {
  const rows = [
    ['① 표면처리','슬래그 존재?','슬래그 치핑 및 박리','치핑 해머 · 니들 스케일러 / 면형 반복','B1','Yes',true],
    ['','스패터 존재?','스패터 긁기 및 국소 연삭','스크레이퍼 · 그라인더 / 점형 국소','B2','Yes',true],
    ['','비드 정리 필요?','용접 비드 돌출부 연삭','디스크 그라인더 / 선형 추종','B3','Yes',true],
    ['','날카로운 모서리 존재?','모서리 라운딩','R ≥ 2 mm · 그라인더 / 선형 추종','B4','Yes',false],
    ['','숍 프라이머 손상 · 녹 존재?','손상 프라이머 및 녹 전처리','파워 브러시 · 디스크 샌더','B5','Yes',true],
    ['','블라스팅 환경 조건 충족?','작업 대기 · 제습 / 가열','RH ≤ 85% · 강판 ≥ 이슬점 + 3℃','BE','No',false],
    ['','블라스팅 · 조도 형성','','블라스팅 노즐 / 면형 래스터','B6','',false],
    ['','청정도 · 조도 충족?','재블라스팅','Sa 2.5 · 조도 30–75 μm','Q1','No',false],
    ['② 청소','연마재 · 분진 잔류?','연마재 및 분진 제거','진공 흡입 · 에어 블로 / 상부→하부','C1','Yes',false],
    ['','유분 · 염분 오염 존재?','표면 오염물 제거','용제 와이핑 · 담수 세척 · 진공 흡입','C2','Yes',true],
    ['③ 도장','도장 환경 조건 충족?','작업 대기 · 제습 / 가열','RH ≤ 85% · 강판 ≥ 이슬점 + 3℃','D0','No',false],
    ['','남은 도장 층 있음?','층별 도장','스트라이프 → 스프레이 / 경화 후 다음 층','D1','Yes',true],
    ['④ 검사','표면 상태 확인','','외관 · 미도장부 · 오염','E1','',false],
    ['','도막 두께 측정','','DFT · 90/10 규칙','E2','',false],
    ['','도장 결함 판별','','핀홀 · 흘러내림 · 들뜸 · 과도막','E3','',false],
    ['','품질 판정 합격?','미달 영역 재작업','국소 연마 → 터치업 도장 / 재검사','E4','No',true]
  ];
  const step=320, first=180, height=first+rows.length*step+120, ns='http://www.w3.org/2000/svg';
  root.style.height=height+'px';
  const svg=document.createElementNS(ns,'svg');svg.classList.add('s4-lines');svg.setAttribute('viewBox',`0 0 1200 ${height}`);svg.setAttribute('preserveAspectRatio','none');root.appendChild(svg);
  function line(d,row,kind,dotted=false){
    const base=document.createElementNS(ns,'path');base.setAttribute('d',d);base.classList.add('base');if(dotted)base.classList.add('return');base.dataset.row=row;base.dataset.kind=kind;svg.appendChild(base);
    const pulse=document.createElementNS(ns,'path');pulse.setAttribute('d',d);pulse.classList.add('pulse');pulse.dataset.row=row;pulse.dataset.kind=kind;svg.appendChild(pulse);
    const length=pulse.getTotalLength();pulse.dataset.length=length;pulse.style.strokeDasharray=`48 ${length+48}`;
  }
  function node(id,title,detail,x,y,w,h,kind,row){const el=document.createElement('div');el.className=`s4-node ${kind}`;el.dataset.node=id;el.dataset.row=row;el.style.cssText=`left:${x/12}%;top:${y}px;width:${w/12}%;height:${h}px`;el.innerHTML=`<span class="s4-node-text">${title}${detail?`<small>${detail}</small>`:''}</span>${kind==='work'||kind==='wait'?'<span class="s4-working">⟳ 재작업 수행 중</span>':''}`;root.appendChild(el);return el}
  function label(text,x,y,row,kind){const el=document.createElement('span');el.className='s4-label';el.textContent=text;el.dataset.row=row;el.dataset.kind=kind;el.style.cssText=`left:${x/12}%;top:${y}px`;root.appendChild(el)}
  node('A','작업 시작','환경 인식 및 작업량 산출 · YOLO · OpenCV',450,20,300,90,'process',-1);line('M600 110 V180',-1,'down');
  rows.forEach(([phase,q,work,detail,id,leftLabel],i)=>{
    const y=first+i*step,decision=q.includes('?');
    if(phase){const el=document.createElement('div');el.className='s4-phase';el.style.top=y-48+'px';el.textContent=phase;root.appendChild(el)}
    node(id,q,decision?'':detail,460,y,280,140,decision?'decision':'process',i);
    if(decision){
      node(id+'a',work,detail,70,y+155,320,90,work.startsWith('작업 대기')?'wait':'work',i);
      line(`M460 ${y+70} H425 Q410 ${y+70} 410 ${y+85} V${y+200} H390`,i,'left');
      line(`M230 ${y+245} V${y+270} H55 V${y-28} H600 V${y}`,i,'loop',true);
      label(leftLabel,395,y+82,i,'left');label(leftLabel==='Yes'?'No ↓':'Yes ↓',615,y+153,i,'down');
    }
    line(`M600 ${y+140} V${y+step}`,i,'down');
  });
  node('M','작업 완료','품질 판정 합격',460,first+rows.length*step,280,90,'process',rows.length);
  return {rows,step,first,lines:[...svg.querySelectorAll('path')]};
};
