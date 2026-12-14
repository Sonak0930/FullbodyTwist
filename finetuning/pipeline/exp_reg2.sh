PY=.venv_yolo/Scripts/python.exe
while ! grep -q ALLDONE finetuning/pipeline/exp_reg.log; do sleep 10; done
for s in 640 1280; do
  v=tex_reg2; [ $s = 1280 ] && v=tex_reg2_1280
  $PY finetuning/pipeline/cli.py train $v --epochs 50 --imgsz $s --batch 4 --weights yolo11n.pt --wait
  r=$(ls -d finetuning/pipeline/runs/${v}_r* | tail -1 | xargs basename)
  $PY finetuning/pipeline/cli.py eval $r > finetuning/pipeline/runs/${v}_eval.txt 2>&1
done
echo ALLDONE
