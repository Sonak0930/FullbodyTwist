const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const COL=['#f97316','#3b82f6','#22c55e','#d946ef','#ef4444','#eab308','#14b8a6','#a855f7'];
let loading=false,V=null,CL=[],IM=[],cur=-1,boxes=[],sel=-1,curC=0,hidden=new Set(),dirty=false,img=null,drag=null;
const api=async(u,o)=>{const r=await fetch(u,o);if(!r.ok){let t=await r.text();throw new Error(r.status+' '+t.replace(/<[^>]+>/g,' ').slice(0,300))}return r.json()};
const J=(m,b)=>({method:m,headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});
const msg=t=>{const m=$('#msg');m.textContent=t;m.style.display=t?'block':'none'};
const guard=f=>async(...a)=>{try{await f(...a)}catch(e){msg('오류: '+e.message)}};
$$('header button').forEach(b=>b.onclick=()=>{go(b.dataset.t)});
function go(t){$$('header button').forEach(x=>x.classList.toggle('on',x.dataset.t==t));$$('.tab').forEach(x=>x.classList.toggle('on',x.id==t));msg('');
 if(t=='train')loadTrain();if(t=='result')loadResult();if(t=='data')loadVers()}
function setV(v){V=v;$('#cur').textContent=v?'버전: '+v:''}
// ---------- data ----------
async function loadVers(){const vs=await api('/api/versions');
 $('#vt').innerHTML='<tr><th>버전</th><th>방식</th><th>이미지</th><th>승인</th><th>박스(클래스별)</th></tr>'+vs.map(v=>`<tr data-v="${v.name}" class="${v.name==V?'sel':''}" style="cursor:pointer"><td>${v.name}</td><td>${v.task=='segment'?'영역':'박스'}</td><td>${v.images}</td><td>${v.approved}</td><td>${Object.entries(v.boxes).map(([k,n])=>k+' '+n).join(' · ')}</td></tr>`).join('');
 $$('#vt tr[data-v]').forEach(r=>r.onclick=()=>{setV(r.dataset.v);loadVers()});
 $('#vact').style.display=V?'block':'none';$('#vname').textContent=V||'';
 const bw=await api('/api/runs');const best=bw.filter(r=>r.status=='done').pop();$('#alw').textContent='사용 모델: '+(best?best.run+' (최신 학습)':'기본 study model + 규칙')}
$('#mk').onclick=guard(async()=>{await api('/api/versions',J('POST',{name:$('#nv').value,task:$('#nt').value}));setV($('#nv').value);$('#nv').value='';loadVers()});
$('#upb').onclick=guard(async()=>{const f=new FormData();[...$('#up').files].forEach(x=>f.append('files',x));
 msg('업로드 중...');const r=await api(`/api/versions/${V}/upload`,{method:'POST',body:f});msg(r.added+'장 추가');loadVers()});
$('#ib').onclick=guard(async()=>{const r=await api(`/api/versions/x/import`,J('POST',{name:$('#in').value,path:$('#ip').value,kind:$('#ik').value,task:$('#itk').value}));setV($('#in').value);msg(r.added+'장 가져옴');loadVers()});
async function poll(key,done){for(;;){const j=await api('/api/jobs/'+key);if(j.status!='running'){return j}await new Promise(r=>setTimeout(r,1500))}}
$('#al').onclick=guard(async()=>{$('#al').disabled=true;msg('자동 라벨 실행 중...');
 await api(`/api/versions/${V}/autolabel`,J('POST',{conf:+$('#alc').value,imgsz:+$('#ali').value,all:$('#alall').checked}));
 const j=await poll('autolabel/'+V);$('#al').disabled=false;msg(j.status=='done'?`${j.result.labelled}장 라벨 완료 (모델: ${j.result.weights})`:'실패: '+j.msg);loadVers()});
// ---------- review ----------
let task='detect',shapes=[],tool='sel',drawing=null,selV=-1,mouse=[0,0];
const cv=$('#cv'),cx=cv.getContext('2d');
const segMode=()=>task=='segment';
async function openReview(v,stem){setV(v);go('review');await loadList(stem)}
$('[data-t=review]').addEventListener('click',()=>{if(V&&!IM.length)loadList()});
async function loadList(stem){if(!V){$('#rv').textContent='데이터 탭에서 버전을 선택하세요';return}
 const r=await api(`/api/versions/${V}/images`);IM=r.images;CL=r.classes;task=r.task||'detect';$('#rv').textContent=V+(segMode()?' (세그멘테이션)':' (박스)');
 $('#segtools').style.display=segMode()?'block':'none';$('#bxhelp').style.display=segMode()?'none':'inline';$('#sghelp').style.display=segMode()?'inline':'none';
 $('#rgc').innerHTML=CL.map((c,i)=>`<option value="${i}">${i+1}. ${c}</option>`).join('');$('#rgc').value=Math.min(2,CL.length-1);
 $('#cls').innerHTML=CL.map((c,i)=>`<div><label><input type="checkbox" checked data-h="${i}"> <span class="sw" style="background:${COL[i%8]}"></span></label><a href="#" data-c="${i}">${i+1}. ${c}</a></div>`).join('');
 $$('[data-h]').forEach(e=>e.onchange=()=>{e.checked?hidden.delete(+e.dataset.h):hidden.add(+e.dataset.h);draw()});
 $$('[data-c]').forEach(e=>e.onclick=ev=>{ev.preventDefault();setCls(+e.dataset.c)});
 renderList();let i=stem?IM.findIndex(x=>x.stem==stem):IM.findIndex(x=>!x.approved);openImg(Math.max(0,i))}
function renderList(){$('#list').innerHTML=IM.map((x,i)=>`<div data-i="${i}" class="${i==cur?'cur':''}"><span>${x.stem}</span><span>${x.approved?'<span class=ok>✔</span>':x.reviewed?'<span class=rv>●</span>':''} <span class=muted>${x.n}</span></span></div>`).join('');
 $$('#list div').forEach(d=>d.onclick=()=>openImg(+d.dataset.i));$('#rst').textContent=`승인 ${IM.filter(x=>x.approved).length}/${IM.length}`}
async function openImg(i){if(loading||i<0||i>=IM.length)return;loading=true;try{if(dirty&&cur>=0)await save(false);cur=i;sel=-1;selV=-1;drawing=null;dirty=false;img=null;boxes=[];shapes=[];
 const x=IM[i];const b=await api(`/api/versions/${V}/labels/${x.stem}`);if(segMode())shapes=b.shapes||[];else boxes=b.boxes||[];
 await new Promise(ok=>{const im=new Image();im.onload=()=>{img=im;cv.width=im.naturalWidth;cv.height=im.naturalHeight;cv.style.width='100%';draw();renderList();ok()};im.onerror=ok;im.src=`/img/${V}/${x.image}?w=1600`});}finally{loading=false}
 const x=IM[cur];const cnt={};(segMode()?shapes.map(s=>s.c):boxes.map(b=>b[0])).forEach(c=>cnt[CL[c]]=(cnt[CL[c]]||0)+1);$('#bi').textContent=Object.entries(cnt).map(([k,n])=>k+' '+n).join('\n');}
const pbox=pts=>{let a=1e9,b=1e9,c=-1e9,d=-1e9;pts.forEach(([x,y])=>{a=Math.min(a,x);b=Math.min(b,y);c=Math.max(c,x);d=Math.max(d,y)});return[a,b,c,d]};
function inPoly(px,py,pts){let r=false;for(let i=0,j=pts.length-1;i<pts.length;j=i++){const[xi,yi]=pts[i],[xj,yj]=pts[j];if((yi>py)!=(yj>py)&&px<(xj-xi)*(py-yi)/(yj-yi)+xi)r=!r}return r}
function draw(){if(!img)return;cx.drawImage(img,0,0);const W=cv.width,H=cv.height,sc=W/cv.clientWidth;
 if(segMode()){
  shapes.forEach((s,k)=>{if(hidden.has(s.c))return;const col=COL[s.c%8];cx.beginPath();s.pts.forEach(([x,y],i)=>i?cx.lineTo(x*W,y*H):cx.moveTo(x*W,y*H));cx.closePath();
   cx.fillStyle=col+(k==sel?'55':'28');cx.fill();cx.strokeStyle=col;cx.lineWidth=(k==sel?4:2)*sc/1.5;cx.stroke();
   if(k==sel){s.pts.forEach(([x,y],i)=>{cx.fillStyle=i==selV?'#fff':col;cx.strokeStyle='#000';cx.lineWidth=1;const r=5*sc;cx.fillRect(x*W-r,y*H-r,2*r,2*r);cx.strokeRect(x*W-r,y*H-r,2*r,2*r)});
    const b=pbox(s.pts);cx.fillStyle='#fff';cx.font=`${16*sc}px sans-serif`;cx.fillText(CL[s.c],b[0]*W,b[1]*H-4)}});
  if(drawing){const col=COL[curC%8];cx.strokeStyle=col;cx.lineWidth=3*sc/1.5;cx.beginPath();
   if(drawing.mode=='poly'){drawing.pts.forEach(([x,y],i)=>i?cx.lineTo(x*W,y*H):cx.moveTo(x*W,y*H));cx.lineTo(mouse[0],mouse[1]);cx.stroke();
    drawing.pts.forEach(([x,y])=>{cx.fillStyle=col;cx.fillRect(x*W-4*sc,y*H-4*sc,8*sc,8*sc)})}
   else{cx.setLineDash([6,4]);cx.strokeRect(drawing.x0,drawing.y0,drawing.x1-drawing.x0,drawing.y1-drawing.y0);cx.setLineDash([])}}
  return}
 boxes.forEach((b,k)=>{if(hidden.has(b[0]))return;const [c,x,y,w,h]=b;cx.strokeStyle=COL[c%8];cx.lineWidth=k==sel?4:2;
  cx.strokeRect((x-w/2)*W,(y-h/2)*H,w*W,h*H);if(k==sel){cx.fillStyle=COL[c%8]+'33';cx.fillRect((x-w/2)*W,(y-h/2)*H,w*W,h*H);cx.fillStyle='#fff';cx.font='18px sans-serif';cx.fillText(CL[c],(x-w/2)*W,(y-h/2)*H-4)}});
 if(drag&&drag.mode=='new'){cx.strokeStyle='#fff';cx.setLineDash([6,4]);cx.strokeRect(drag.x0,drag.y0,drag.x1-drag.x0,drag.y1-drag.y0);cx.setLineDash([])}}
const pos=e=>{const r=cv.getBoundingClientRect();return[(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height]};
function hit(px,py){const W=cv.width,H=cv.height;let best=-1,ba=1e18;boxes.forEach((b,k)=>{if(hidden.has(b[0]))return;const [c,x,y,w,h]=b;
 if(px>=(x-w/2)*W&&px<=(x+w/2)*W&&py>=(y-h/2)*H&&py<=(y+h/2)*H){const a=w*h;if(a<ba){ba=a;best=k}}});return best}
function segHit(px,py){const W=cv.width,H=cv.height;let best=-1,ba=1e18;shapes.forEach((s,k)=>{if(hidden.has(s.c))return;if(inPoly(px/W,py/H,s.pts)){const b=pbox(s.pts),a=(b[2]-b[0])*(b[3]-b[1]);if(a<ba){ba=a;best=k}}});return best}
function vertexAt(px,py){if(sel<0)return-1;const W=cv.width,H=cv.height,r=12*cv.width/cv.clientWidth;return shapes[sel].pts.findIndex(([x,y])=>Math.hypot(x*W-px,y*H-py)<r)}
function edgeAt(px,py){if(sel<0)return null;const W=cv.width,H=cv.height,p=shapes[sel].pts,r=10*cv.width/cv.clientWidth;
 for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];const ax=a[0]*W,ay=a[1]*H,bx=b[0]*W,by=b[1]*H;const dx=bx-ax,dy=by-ay,l=dx*dx+dy*dy||1;
  let t=Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/l));if(Math.hypot(ax+t*dx-px,ay+t*dy-py)<r)return i}return null}
function finishPoly(){if(drawing&&drawing.mode=='poly'&&drawing.pts.length>=3){shapes.push({c:curC,pts:drawing.pts});sel=shapes.length-1;dirty=true}drawing=null;draw()}
function setTool(t){tool=t;drawing=null;$$('#segtools [data-tool]').forEach(b=>b.classList.toggle('on',b.dataset.tool==t));draw()}
$$('#segtools [data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));
cv.onmousedown=e=>{const [px,py]=pos(e),W=cv.width,H=cv.height;
 if(segMode()){if(e.button==2)return;
  if(tool=='poly'){const pt=[px/W,py/H];if(!drawing)drawing={mode:'poly',pts:[pt]};else{const f=drawing.pts[0];if(drawing.pts.length>=3&&Math.hypot(f[0]*W-px,f[1]*H-py)<14*W/cv.clientWidth){finishPoly();return}drawing.pts.push(pt)}draw();return}
  if(tool=='rect'){drawing={mode:'rect',x0:px,y0:py,x1:px,y1:py};return}
  const v=vertexAt(px,py);if(v>=0){selV=v;drag={mode:'vtx'};draw();return}
  const k=segHit(px,py);if(k>=0){sel=k;selV=-1;drag={mode:'mv',px,py,pts:shapes[k].pts.map(p=>[...p])};draw()}else{sel=-1;selV=-1;draw()}return}
 if(sel>=0){const [c,x,y,w,h]=boxes[sel];const cr=[[x-w/2,y-h/2],[x+w/2,y-h/2],[x-w/2,y+h/2],[x+w/2,y+h/2]];
  for(let q=0;q<4;q++)if(Math.hypot(cr[q][0]*W-px,cr[q][1]*H-py)<14){const o=cr[3-q];drag={mode:'rs',ox:o[0]*W,oy:o[1]*H};return}}
 const k=hit(px,py);if(k>=0){sel=k;drag={mode:'mv',px,py,b:[...boxes[k]]};draw()}else{sel=-1;drag={mode:'new',x0:px,y0:py,x1:px,y1:py};draw()}};
cv.onmousemove=e=>{const [px,py]=pos(e),W=cv.width,H=cv.height;mouse=[px,py];
 if(segMode()){if(drawing&&drawing.mode=='rect'){drawing.x1=px;drawing.y1=py;draw();return}if(drawing&&drawing.mode=='poly'){draw();return}
  if(!drag)return;const s=shapes[sel];if(!s)return;
  if(drag.mode=='vtx'){s.pts[selV]=[Math.min(1,Math.max(0,px/W)),Math.min(1,Math.max(0,py/H))];dirty=true}
  else if(drag.mode=='mv'){const dx=(px-drag.px)/W,dy=(py-drag.py)/H;s.pts=drag.pts.map(([x,y])=>[x+dx,y+dy]);dirty=true}draw();return}
 if(!drag)return;
 if(drag.mode=='new'){drag.x1=px;drag.y1=py}
 else if(drag.mode=='mv'){const b=boxes[sel];b[1]=drag.b[1]+(px-drag.px)/W;b[2]=drag.b[2]+(py-drag.py)/H;dirty=true}
 else{const b=boxes[sel];b[1]=(px+drag.ox)/2/W;b[2]=(py+drag.oy)/2/H;b[3]=Math.abs(px-drag.ox)/W;b[4]=Math.abs(py-drag.oy)/H;dirty=true}draw()};
cv.ondblclick=e=>{if(!segMode())return;const [px,py]=pos(e),W=cv.width,H=cv.height;
 if(tool=='poly'){if(drawing){drawing.pts.pop();finishPoly()}return}
 const i=edgeAt(px,py);if(i!==null&&vertexAt(px,py)<0){shapes[sel].pts.splice(i+1,0,[px/W,py/H]);selV=i+1;dirty=true;draw()}};
cv.oncontextmenu=e=>{if(!segMode())return;e.preventDefault();const [px,py]=pos(e),v=vertexAt(px,py);
 if(v>=0&&shapes[sel].pts.length>3){shapes[sel].pts.splice(v,1);selV=-1;dirty=true;draw()}};
window.onmouseup=()=>{const W=cv.width,H=cv.height;
 if(segMode()){if(drawing&&drawing.mode=='rect'){const x0=Math.min(drawing.x0,drawing.x1)/W,x1=Math.max(drawing.x0,drawing.x1)/W,y0=Math.min(drawing.y0,drawing.y1)/H,y1=Math.max(drawing.y0,drawing.y1)/H;
   if((x1-x0)*W>4&&(y1-y0)*H>4){shapes.push({c:curC,pts:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]});sel=shapes.length-1;dirty=true}drawing=null}
  drag=null;draw();return}
 if(!drag)return;
 if(drag.mode=='new'){const w=Math.abs(drag.x1-drag.x0),h=Math.abs(drag.y1-drag.y0);
  if(w>4&&h>4){boxes.push([curC,(drag.x0+drag.x1)/2/W,(drag.y0+drag.y1)/2/H,w/W,h/H]);sel=boxes.length-1;dirty=true}}
 drag=null;draw()};
function setCls(c){curC=c;if(sel>=0){if(segMode())shapes[sel].c=c;else boxes[sel][0]=c;dirty=true;draw()}$$('[data-c]').forEach(a=>a.style.fontWeight=+a.dataset.c==c?'bold':'')}
async function save(approve){if(loading&&approve!==false||!img&&approve!==false)return;const x=IM[cur];const body=segMode()?{shapes}:{boxes};if(approve!==undefined&&approve!==false)body.approved=approve;
 await api(`/api/versions/${V}/labels/${x.stem}`,J('PUT',body));x.reviewed=true;if(approve===true)x.approved=true;if(approve==='no')x.approved=false;x.n=segMode()?shapes.length:boxes.length;dirty=false;renderList()}
$('#sv').onclick=guard(()=>{if(loading||!img)return;return save(false)});
$('#ap').onclick=guard(async()=>{if(loading||!img)return;await save(true);await openImg(cur+1)});
$('#un').onclick=guard(async()=>{const body=segMode()?{shapes,approved:false}:{boxes,approved:false};await api(`/api/versions/${V}/labels/${IM[cur].stem}`,J('PUT',body));IM[cur].approved=false;dirty=false;renderList()});
let armed=0;$('#apall').onclick=guard(async()=>{const b=$('#apall');if(!armed){armed=setTimeout(()=>{armed=0;b.textContent='전체 승인'},4000);b.textContent='정말 전체 승인? (다시 클릭)';return}clearTimeout(armed);armed=0;b.textContent='전체 승인';await api(`/api/versions/${V}/approve`,J('POST',{}));IM.forEach(x=>x.approved=x.reviewed=true);renderList()});
$('#dm').onclick=()=>{const m=+$('#mins').value,W=cv.width,H=cv.height;
 if(segMode()){const n=shapes.length;shapes=shapes.filter(s=>{if(CL[s.c]!='spatter')return true;const b=pbox(s.pts);return !((b[2]-b[0])*W<=m&&(b[3]-b[1])*H<=m)});dirty=true;sel=-1;draw();msg(`${n-shapes.length}개 spatter 삭제 (저장 전)`);return}
 const n=boxes.length;boxes=boxes.filter(b=>!(CL[b[0]]=='spatter'&&b[3]*W<=m&&b[4]*H<=m));dirty=true;sel=-1;draw();msg(`${n-boxes.length}개 spatter 삭제 (저장 전)`)};
async function regionize(all){if(dirty)await save(false);const stems=all?undefined:[IM[cur].stem];
 const r=await api(`/api/versions/${V}/regionize`,J('POST',{cls:+$('#rgc').value,gap_px:+$('#rgg').value,min_n:+$('#rgn').value,drop_inside:$('#rgd').checked?CL.indexOf('rust'):-1,stems}));
 msg(`영역 묶기: ${r.before}개 → ${r.after}개 (${all?'승인 안 된 이미지 전체':'이 이미지'})`);const c=cur;cur=-1;await loadList(IM[c].stem)}
$('#rg1').onclick=guard(()=>regionize(false));
$('#rga').onclick=guard(()=>regionize(true));
$('#ai').onclick=guard(async()=>{await api(`/api/versions/${V}/ai_review`,J('POST'))});
document.onkeydown=e=>{if(!$('#review').classList.contains('on')||/INPUT|SELECT/.test(e.target.tagName))return;
 if(segMode()){if(e.key=='Escape'){drawing=null;draw();return}if(e.key=='Enter'&&drawing){finishPoly();return}
  if(e.key=='v')return setTool('sel');if(e.key=='p')return setTool('poly');if(e.key=='r')return setTool('rect')}
 if(e.key=='Delete'||e.key=='Backspace'){if(segMode()){if(drawing&&drawing.mode=='poly'){drawing.pts.pop();if(!drawing.pts.length)drawing=null;draw()}else if(sel>=0){shapes.splice(sel,1);sel=-1;selV=-1;dirty=true;draw()}}
  else if(sel>=0){boxes.splice(sel,1);sel=-1;dirty=true;draw()}}
 else if(/^[1-9]$/.test(e.key)&&+e.key<=CL.length)setCls(+e.key-1);
 else if(e.key=='s')guard(()=>save(false))();else if(e.key=='a')$('#ap').click();
 else if(e.key=='ArrowRight')openImg(cur+1);else if(e.key=='ArrowLeft')openImg(cur-1)};
// ---------- train ----------
let trun=null,tt=null;
async function loadTrain(){const vs=await api('/api/versions');$('#tv').innerHTML=vs.map(v=>`<option ${v.name==V?'selected':''}>${v.name}</option>`).join('');
 const s=vs.find(v=>v.name==$('#tv').value);$('#tinfo').textContent=s?`승인 ${s.approved}/${s.images}장만 학습에 사용됩니다.`:'';
 const rs=await api('/api/runs');$('#rt').innerHTML='<tr><th>run</th><th>버전</th><th>상태</th><th>mAP50</th></tr>'+rs.map(r=>`<tr><td>${r.run}</td><td>${r.version}</td><td>${r.status}</td><td>${r.metrics?r.metrics.overall.mAP50.toFixed(3):'-'}</td></tr>`).reverse().join('');
 const run=trun||(rs.filter(r=>r.status=='running').pop()||{}).run;if(run)watch(run)}
$('#tv').onchange=loadTrain;
$('#ts_go').onclick=guard(async()=>{const r=await api(`/api/versions/${$('#tv').value}/train`,J('POST',{epochs:+$('#te').value,imgsz:+$('#ts').value,batch:+$('#tb').value,weights:$('#tw').value}));watch(r.run)});
function watch(run){trun=run;clearInterval(tt);const f=async()=>{const s=await api('/api/runs/'+run);$('#rn').textContent=`${run} — ${s.status}`;
 const p=s.epochs?Math.min(100,100*(s.epoch||0)/s.epochs):0;$('#pb').style.width=(s.status=='done'?100:p)+'%';
 $('#rinfo').textContent=`epoch ${s.epoch||0}/${s.epochs} `+Object.entries(s.last||{}).map(([k,v])=>k+'='+(+v).toFixed(3)).join('  ');
 const l=$('#rlog');l.textContent=s.tail.replace(/\x1b\[[0-9;]*[A-Za-z]/g,'');l.scrollTop=1e9;
 if(s.status!='running'){clearInterval(tt);if(s.status=='done')loadTrainTable()}};f();tt=setInterval(guard(f),3000)}
async function loadTrainTable(){const rs=await api('/api/runs');$('#rt').innerHTML='<tr><th>run</th><th>버전</th><th>상태</th><th>mAP50</th></tr>'+rs.map(r=>`<tr><td>${r.run}</td><td>${r.version}</td><td>${r.status}</td><td>${r.metrics?r.metrics.overall.mAP50.toFixed(3):'-'}</td></tr>`).reverse().join('')}
// ---------- result ----------
let M=null,pvState=null;
async function loadResult(){const rs=(await api('/api/runs')).filter(r=>r.status=='done');
 $('#rr').innerHTML=rs.map(r=>`<option ${r.run==(trun)?'selected':''}>${r.run}</option>`).reverse().join('');if(rs.length)showMetrics()}
$('#rr').onchange=guard(showMetrics);
async function showMetrics(){const run=$('#rr').value;M=await api(`/api/runs/${run}/metrics`);if(!M){$('#mt').innerHTML='<span class="muted">아직 평가 전 — "평가 실행"을 누르세요</span>';$('#gal').innerHTML='';return}
 const o=M.overall;let h=`<b>전체</b> P ${o.P.toFixed(3)} · R ${o.R.toFixed(3)} · mAP50 ${o.mAP50.toFixed(3)} · mAP50-95 ${o['mAP50-95'].toFixed(3)}<table><tr><th>클래스</th><th>P</th><th>R</th><th>AP50</th><th>TP</th><th>FP</th><th>FN</th></tr>`;
 for(const [n,c] of Object.entries(M.counts)){const p=M.per_class[n]||{};h+=`<tr><td>${n}</td><td>${p.P!=null?p.P.toFixed(3):'-'}</td><td>${p.R!=null?p.R.toFixed(3):'-'}</td><td>${p.AP50!=null?p['AP50'].toFixed(3):'-'}</td><td>${c.tp}</td><td>${c.fp}</td><td>${c.fn}</td></tr>`}
 const rs=await api('/api/runs');const prev=rs.filter(r=>r.metrics&&r.run!=run);
 if(prev.length)h+='</table><br><b>이전 학습 비교</b> '+prev.map(r=>`${r.run}: mAP50 ${r.metrics.overall.mAP50.toFixed(3)}`).join(' · ');else h+='</table>';
 $('#mt').innerHTML=h;$('#gal').innerHTML=M.images.map(i=>`<div data-s="${i.stem}"><img src="/runimg/${run}/${i.image}?w=300" style="width:100%"><br>${i.stem}<br>FP ${i.fp} · FN ${i.fn} · GT ${i.gt}</div>`).join('');
 $$('#gal div').forEach(d=>d.onclick=guard(()=>preview(run,d.dataset.s)))}
$('#re').onclick=guard(async()=>{const run=$('#rr').value;$('#re').disabled=true;$('#rm').textContent='평가 중...';await api(`/api/runs/${run}/eval`,J('POST',{conf:+$('#rc').value}));
 const j=await poll('eval/'+run);$('#re').disabled=false;$('#rm').textContent=j.status=='done'?'완료':'실패 '+j.msg;showMetrics()});
async function preview(run,stem){const d=await api(`/api/runs/${run}/predict/${stem}?conf=${$('#rc').value}`);pvState={d,run,stem};$('#pv').style.display='block';$('#pvt').textContent=stem;
 const im=new Image();im.onload=()=>{const c=$('#pc');c.width=im.naturalWidth;c.height=im.naturalHeight;c.style.width='100%';const x=c.getContext('2d');x.drawImage(im,0,0);
  const dr=(bs,col,dash)=>{x.strokeStyle=col;x.lineWidth=3;x.setLineDash(dash);bs.forEach(([k,cx_,cy,w,h])=>x.strokeRect((cx_-w/2)*c.width,(cy-h/2)*c.height,w*c.width,h*c.height))};
  dr(d.gt,'#22c55e',[]);dr(d.pred,'#ef4444',[8,5]);$('#pv').scrollIntoView()};im.src=`/runimg/${run}/${d.image}?w=1600`}
$('#pvo').onclick=guard(()=>openReview(pvState.d.version,pvState.stem));
loadVers();
