import sys, shutil, time
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
old = """  const camZ = SC.ztop + 0.5, camB = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.091, 0.017), new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.5 }));
  camB.position.set(SC.cx, 0, camZ); scBoard.add(camB);
"""
new = """  // OAK-D Lite (Luxonis 공식 사양: 91 x 28 x 17.5 mm, 61 g, 스테레오 기준선 75 mm). 렌즈면이 작업판(-z)을 내려다봄, 긴 변 = 좌우(y).
  // 앞면: 검은 유리 패널 + 양 끝 OV7251 흑백 스테레오 렌즈(±37.5 mm), 가운데 IMX214 컬러 렌즈. 뒷면: 방열 핀, 양 끝 고정 나사 구멍. 아래 긴 옆면: USB-C.
  const camZ = SC.ztop + 0.5, camB = new THREE.Group(); camB.name = 'oakdLite';
  { const OAK = { w: 0.091, h: 0.028, d: 0.0175, fin: 0.0018, base: 0.012 }, bodyD = OAK.d - OAK.fin, ob = 0.0012, zf = -OAK.d / 2, zb = zf + bodyD;
    const shell = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.55, metalness: 0.25 });
    const gloss = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.1, metalness: 0.2 });
    const hole = new THREE.MeshBasicMaterial({ color: 0x020202 });
    const bodyG = new THREE.ExtrudeGeometry(rr(OAK.h - 2 * ob, OAK.w - 2 * ob, 0.0045), { depth: bodyD - 2 * ob, bevelEnabled: true, bevelThickness: ob, bevelSize: ob, bevelSegments: 3, curveSegments: 10 });
    bodyG.translate(0, 0, zf + ob); const body = new THREE.Mesh(bodyG, shell); body.castShadow = true; camB.add(body);
    const face = new THREE.Mesh(new THREE.ShapeGeometry(rr(OAK.h - 0.0042, OAK.w - 0.0042, 0.0032), 10), gloss);   // 앞 유리 패널
    face.rotation.x = PI; face.position.z = zf - 0.00005; camB.add(face);
    const lens = (y, rBez, rGlass) => {                                                                              // 렌즈: 금속 테두리 + 검은 경통 + 푸른빛 유리
      const bez = new THREE.Mesh(new THREE.CylinderGeometry(rBez, rBez, 0.0008, 28), new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.35, metalness: 0.7 }));
      bez.rotation.x = PI / 2; bez.position.set(0, y, zf - 0.0004); camB.add(bez);
      const g = new THREE.Mesh(new THREE.CircleGeometry(rGlass, 28), new THREE.MeshStandardMaterial({ color: 0x0b1626, roughness: 0.05, metalness: 0.9, emissive: 0x050a14 }));
      g.rotation.x = PI; g.position.set(0, y, zf - 0.00085); camB.add(g); };
    lens(-0.0375, 0.0042, 0.0026); lens(0.0375, 0.0042, 0.0026); lens(0, 0.0033, 0.0018);
    const finM = new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.5, metalness: 0.35 }), nFin = 21, finSpan = 0.068;   // 뒷면 방열 핀 (긴 변을 따라 줄지어 섬)
    for (let i = 0; i < nFin; i++) { const f = new THREE.Mesh(new THREE.BoxGeometry(OAK.h - 0.0036, 0.0011, OAK.fin), finM); f.position.set(0, -finSpan / 2 + i * finSpan / (nFin - 1), zb + OAK.fin / 2); f.castShadow = true; camB.add(f); }
    [-1, 1].forEach(k => { const h = new THREE.Mesh(new THREE.CircleGeometry(0.0021, 20), hole); h.position.set(0.004, k * 0.0405, zb + 0.00005); camB.add(h);   // 뒷면 양 끝 고정 나사 구멍
      const r = new THREE.Mesh(new THREE.RingGeometry(0.0021, 0.0029, 20), finM); r.position.copy(h.position); r.position.z += 0.00002; camB.add(r); });
    const usb = new THREE.Mesh(new THREE.BoxGeometry(0.0006, 0.0089, 0.0031), hole); usb.position.set(OAK.h / 2 - 0.0002, 0, zf + bodyD / 2); camB.add(usb);   // 아래 옆면 USB-C
    const usbR = new THREE.Mesh(new THREE.BoxGeometry(0.0004, 0.0105, 0.0047), finM); usbR.position.set(OAK.h / 2 - 0.00025, 0, zf + bodyD / 2); camB.add(usbR); }
  camB.position.set(SC.cx, 0, camZ); scBoard.add(camB); SC.oakd = camB;
"""
if s.count(old) != 1: sys.exit('anchor count %d' % s.count(old))
shutil.copy(p, p + '.bak_oakd_' + time.strftime('%H%M%S'))
open(p, 'w', encoding='utf-8', newline='').write(s.replace(old, new))
print('ok')
