PY=.venv_yolo/Scripts/python.exe
for s in 640 1280; do
  $PY finetuning/pipeline/cli.py train rf_$s --epochs 50 --imgsz $s --batch 4 --weights yolo11n.pt --wait
  $PY finetuning/pipeline/cli.py eval rf_${s}_r01 > finetuning/pipeline/runs/rf_${s}_eval.txt 2>&1
done
echo ALLDONE
