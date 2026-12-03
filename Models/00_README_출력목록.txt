SO-ARM101 펜 툴 v4.2 + PW517 더미 펜 — 최종 출력물 (2026-11-27)
설정: Cura 5.14 "Moment PLA 0.2" (0.2mm, PLA 230/55°C, 서포트 없음). 펜만 Brim.

[툴] 한 판에 다 뽑기:  {프린터}_all5_one_plate.gcode   (A + B + 칼라 2 + 캡)
     M160P 2h52m / M220P 2h41m, 약 30g

     나눠 뽑기:
       set1_A+B                 M160P 2h28m / M220P 2h18m
       set2_Collar_x2+Cap       M160P 0h25m / M220P 0h24m
     하나씩:
       1_A_Angle_v42f           M160P 1h05m / M220P 1h02m
       2_B_PenFlange_v42h       M160P 1h21m / M220P 1h15m
       3_Collar_v42_x1          0h04m  ← 칼라는 2개 필요, 두 번 출력
       4_Cap_v41                0h16m

[펜] 5_PW517_pen_v2_snap      M160P 1h16m / M220P 1h14m, 11g
     몸통 + 펜촉 + 스냅 핀 2개(1개 예비). 핀을 몸통에 끼우고 펜촉을 눌러 딸깍.

[하드웨어] M3 둥근머리 8mm x4(혼), 10mm x6(B→A 4, 캡 2), M3 육각너트 x6,
          Ø3x10 핀 x2, O링 M14x2.5 x2, 스프링 OD20 x 선경0.9 x 자유20

폴더
  gcode_M160P\  Moment M160P (높이 160) 용
  gcode_M220P\  Moment M220P (220) 용
  stl\          출력 방향으로 놓인 STL (Cura에서 다시 슬라이스할 때)
                A_Angle_v42f, B_PenFlange_v42h, P_Collar_v42, P_Cap_v41,
                PW517_v2_plate(펜 한 판) / body / nib / snappin
