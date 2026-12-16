"""Label a dataset version's images with Claude vision (region boxes) into a NEW version.
Usage (in your own terminal, so the key never leaves your machine):
  $env:ANTHROPIC_API_KEY = "<your key>"
  .venv_yolo\Scripts\python.exe backend\supervisor\nodes\detection\training\claude_label.py <src_version> <new_version> [--model claude-sonnet-5-5]
Calls the API once per image (image + the prompt below). Cost is small for ~20 images."""
import argparse, base64, json, re, sys
from pathlib import Path
import cv2
sys.path.insert(0, str(Path(__file__).parent))
from core import dataset
from core.common import imread, write_boxes, CLASSES

PROMPT = """You are labelling defects on a steel plate image for an object detector (ship ballast tank weld surface preparation).
Return axis-aligned bounding boxes, in normalised image coordinates (0..1, origin top-left), as JSON only.

Classes and how to box them:
- spatter: REGION boxes. One box around each cluster/cloud of many small metal droplets. Do not box single droplets. Skip clusters of fewer than ~5 droplets.
- rust: REGION boxes. One box around each patch of orange-brown corrosion spots. Not around dark heat discolouration.
- excess_weld: one box per raised lump of weld metal that sticks out beyond the normal bead.
- slag: one box per dark, rough, glassy slag lump on or beside the bead.
- damaged_primer: one box around each darkened / browned heat-affected band where the primer is burnt.

Be conservative: only box what you can see. Boxes must tightly enclose the object or cluster.
Output exactly: {"boxes":[{"class":"spatter","box":[x1,y1,x2,y2]}, ...]}  with class one of %s."""

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('dst'); ap.add_argument('--model', default='claude-sonnet-5-5')
a = ap.parse_args()
import anthropic
client = anthropic.Anthropic()

meta = dataset.load_meta(a.src); sd = dataset.vdir(a.src)
dataset.create_version(a.dst)
dataset.add_images(a.dst, [sd / 'images' / st['image'] for st in meta['status'].values()], source='claude')
dm = dataset.load_meta(a.dst); dd = dataset.vdir(a.dst); n_total = 0
for stem, st in dm['status'].items():
    img = imread(dd / 'images' / st['image']); h, w = img.shape[:2]
    s = 1568 / max(h, w)
    small = cv2.resize(img, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA) if s < 1 else img
    b64 = base64.b64encode(cv2.imencode('.jpg', small, [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes()).decode()
    r = client.messages.create(model=a.model, max_tokens=4000, messages=[{'role': 'user', 'content': [
        {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/jpeg', 'data': b64}},
        {'type': 'text', 'text': PROMPT % CLASSES}]}])
    txt = r.content[0].text
    try:
        items = json.loads(re.search(r'\{.*\}', txt, re.S).group(0))['boxes']
    except Exception as e:
        print(stem, 'PARSE FAIL', e); items = []
    boxes = []
    for it in items:
        if it.get('class') not in CLASSES:
            continue
        x1, y1, x2, y2 = [min(1, max(0, float(v))) for v in it['box']]
        if x2 > x1 and y2 > y1:
            boxes.append((CLASSES.index(it['class']), (x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1))
    write_boxes(dd / 'labels' / f'{stem}.txt', boxes); n_total += len(boxes)
    print(stem, len(boxes), 'boxes', flush=True)
print('total', n_total)
