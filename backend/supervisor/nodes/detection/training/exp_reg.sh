PY=.venv_yolo/Scripts/python.exe
for s in 640 1280; do
  v=tex_reg; [ $s = 1280 ] && v=tex_reg1280
  $PY backend/supervisor/nodes/detection/training/cli.py train $v --epochs 50 --imgsz $s --batch 4 --weights yolo11n.pt --wait
  r=$(ls -d backend/supervisor/nodes/detection/training/runs/${v}_r* | tail -1 | xargs basename)
  $PY backend/supervisor/nodes/detection/training/cli.py eval $r > backend/supervisor/nodes/detection/training/runs/${v}_eval.txt 2>&1
done
echo ALLDONE
