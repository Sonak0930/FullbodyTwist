// fx.js — 도구별 입자 이펙트 (2D 오버레이, 화면 좌표). 제거된 부피(vol)에 비례해 발생. 표면 상태에는 되돌려 얹지 않음(단순화).
(function () {
  const P = [], MAX = 2500;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const Fx = { P, light: 0 };

  // k: 종류, (sx,sy): 화면 접점, ang: 진행 방향(화면 기준 rad, y 아래 +), n: 개수, z: px/mm
  Fx.emit = function (k, sx, sy, ang, n, z) {
    n = Math.min(Math.round(n), 80);
    for (let i = 0; i < n && P.length < MAX; i++) {
      const a = ang + Math.PI + rnd(-1.1, 1.1);   // 진행 반대쪽 부채꼴로 튐
      const p = { k, x: sx + rnd(-4, 4), y: sy + rnd(-4, 4), age: 0, z };
      if (k === 'spark') { const v = rnd(250, 700); p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v - rnd(40, 160); p.ttl = rnd(0.25, 0.7); p.s = rnd(0.8, 1.7); p.floor = sy + rnd(10, 120); }
      else if (k === 'dust') { const v = rnd(20, 90); p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v - rnd(5, 30); p.ttl = rnd(0.5, 1.3); p.s = rnd(4, 11); }
      else if (k === 'chip') { const v = rnd(90, 360); const aa = rnd(0, 6.283); p.vx = Math.cos(aa) * v; p.vy = Math.sin(aa) * v - rnd(60, 200); p.ttl = rnd(0.35, 0.9); p.s = rnd(1.2, 3.2); p.rot = rnd(0, 6); p.floor = sy + rnd(15, 90); p.c = Math.random() < 0.6 ? '#4a3626' : '#6a6a70'; }
      else if (k === 'shaving') { const v = rnd(60, 220); p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v - rnd(40, 140); p.ttl = rnd(0.4, 1.0); p.s = rnd(3, 8); p.rot = rnd(0, 6); p.floor = sy + rnd(10, 80); }
      else if (k === 'mist') { const v = rnd(30, 160); const aa = rnd(0, 6.283); p.vx = Math.cos(aa) * v; p.vy = Math.sin(aa) * v - rnd(10, 60); p.ttl = rnd(0.7, 1.6); p.s = rnd(8, 22); }
      P.push(p);
    }
    if (k === 'spark') Fx.light = Math.min(1, Fx.light + 0.35);
  };

  Fx.update = function (dt) {
    Fx.light *= Math.pow(0.001, dt);
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i]; p.age += dt;
      if (p.age > p.ttl) { P.splice(i, 1); continue; }
      const g = p.k === 'spark' ? 900 : p.k === 'chip' || p.k === 'shaving' ? 1000 : -15;
      const drag = p.k === 'dust' || p.k === 'mist' ? 2.2 : p.k === 'spark' ? 0.6 : 0.5;
      p.vx *= Math.exp(-drag * dt); p.vy = p.vy * Math.exp(-drag * dt) + g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.floor && p.y > p.floor) { p.y = p.floor; p.vy *= -0.35; p.vx *= 0.6; }
    }
  };

  Fx.draw = function (g) {
    for (const p of P) {
      const t = p.age / p.ttl;
      if (p.k === 'spark') {
        const c = t < 0.3 ? `255,${220 - t * 300 | 0},${120 - t * 300 | 0}` : t < 0.7 ? `255,${130 - (t - 0.3) * 150 | 0},30` : `150,50,20`;
        g.globalCompositeOperation = 'lighter'; g.strokeStyle = `rgba(${c},${1 - t * 0.9})`; g.lineWidth = p.s; g.lineCap = 'round';
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022); g.stroke();
      } else if (p.k === 'dust' || p.k === 'mist') {
        g.globalCompositeOperation = 'source-over';
        const r = p.s * (1 + t * 2.2), a = (1 - t) * (p.k === 'mist' ? 0.16 : 0.2);
        const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r); gr.addColorStop(0, `rgba(190,185,175,${a})`); gr.addColorStop(1, 'rgba(190,185,175,0)');
        g.fillStyle = gr; g.fillRect(p.x - r, p.y - r, r * 2, r * 2);
      } else if (p.k === 'chip') {
        g.globalCompositeOperation = 'source-over'; g.fillStyle = p.c; g.globalAlpha = 1 - t * t;
        g.save(); g.translate(p.x, p.y); g.rotate(p.rot + p.age * 8); g.fillRect(-p.s, -p.s * 0.6, p.s * 2, p.s * 1.2); g.restore(); g.globalAlpha = 1;
      } else if (p.k === 'shaving') {
        g.globalCompositeOperation = 'source-over'; g.strokeStyle = `rgba(150,150,155,${1 - t})`; g.lineWidth = 1.6; g.lineCap = 'round';
        g.beginPath(); g.arc(p.x, p.y, p.s, p.rot, p.rot + 4.2 + t * 2); g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
  };
  window.Fx = Fx;
})();
