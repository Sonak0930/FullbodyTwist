"""작업 검사 노드 (inspection/). 노드 본체는 node.py. 이 폴더에는 이 노드에 딸린 코드(학습·보정·구동 등)를 함께 둔다.
예전처럼 `from backend.supervisor.nodes.inspection import ...` 로 그대로 쓸 수 있게 node.py 의 이름을 전부 내보낸다."""
from .node import *            # noqa: F401,F403
from . import node as _node
globals().update({k: v for k, v in vars(_node).items() if k.startswith('_') and not k.startswith('__')})   # 밑줄 이름도
