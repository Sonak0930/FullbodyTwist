PY=.venv_yolo/Scripts/python.exe
while ! grep -q ALLDONE backend/supervisor/nodes/detection/training/exp_rf.log; do sleep 10; done
for s in 640 1280; do
  $PY backend/supervisor/nodes/detection/training/cli.py train tex_f$s --epochs 50 --imgsz $s --batch 4 --weights yolo11n.pt --wait
  $PY backend/supervisor/nodes/detection/training/cli.py eval tex_f${s}_r01 > backend/supervisor/nodes/detection/training/runs/tex_f${s}_eval.txt 2>&1
done
echo ALLDONE
