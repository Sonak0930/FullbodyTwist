PY=.venv_yolo/Scripts/python.exe
for s in 640 1280; do
  v=tex_reg; [ $s = 1280 ] && v=tex_reg1280
  $PY cv/pipeline/cli.py train $v --epochs 50 --imgsz $s --batch 4 --weights yolo11n.pt --wait
  r=$(ls -d cv/pipeline/runs/${v}_r* | tail -1 | xargs basename)
  $PY cv/pipeline/cli.py eval $r > cv/pipeline/runs/${v}_eval.txt 2>&1
done
echo ALLDONE
