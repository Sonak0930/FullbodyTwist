"""작업 검사 노드: 작업 후 영상을 다시 인식해 같은 판단 노드의 대상이 남았는지 본다 (흐름도 점선 복귀).

남은 대상이 없으면 합격 → 다음 판단 노드. 남아 있으면 그 대상만으로 재작업.
청정도(Sa 2.5)·조도 같은 실측 판정은 연구 범위 밖이라 블라스팅(6_blast)은 수행 여부로 합격 처리한다.
"""


class InspectionNode:
    def __init__(self, detector, decision):
        self.detector, self.decision = detector, decision

    def __call__(self, stage, after_img):
        dets = self.detector(after_img)
        if stage in ('4_edge', '6_blast'):
            return True, [], dets
        left = self.decision.targets(stage, dets)
        return not left, left, dets
