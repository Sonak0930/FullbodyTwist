"""README.md와 보호도장_작업흐름.mmd를 mermaid_editor.html 안에 반영한다.

사용법 (workflow-diagram 폴더에서):
    python tools/embed_docs.py

- README.md            -> HTML "설명" 탭 (<!--DOC_MD--> 구간)
- 보호도장_작업흐름.mmd -> HTML 기본 흐름도 코드 (<!--MMD--> 구간, "원본 코드" 버튼으로 불러옴)
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML = ROOT / "mermaid_editor.html"
README = ROOT / "README.md"
MMD = ROOT / "보호도장_작업흐름.mmd"


def safe(text: str) -> str:
    # 내용 안의 </script 가 HTML 스크립트 블록을 닫지 않도록 막는다.
    return text.replace("</script", "<\\/script")


def replace_block(html: str, start: str, end: str, body: str) -> str:
    i = html.index(start) + len(start)
    j = html.index(end, i)
    return html[:i] + body + html[j:]


def main() -> None:
    html = HTML.read_text(encoding="utf-8")
    readme = README.read_text(encoding="utf-8").replace("\r\n", "\n")
    mmd = MMD.read_text(encoding="utf-8").replace("\r\n", "\n")
    html = replace_block(
        html, "<!--DOC_MD-->", "<!--/DOC_MD-->",
        '<script type="text/markdown" id="docMd">\n' + safe(readme) + "</script>",
    )
    html = replace_block(
        html, "<!--MMD-->", "<!--/MMD-->",
        '<script type="text/plain" id="defaultCode">' + safe(mmd) + "</script>",
    )
    HTML.write_text(html, encoding="utf-8", newline="\n")
    print(f"반영 완료: README.md {len(readme):,}자, .mmd {mmd.count(chr(10)) + 1}줄 -> {HTML.name}")


if __name__ == "__main__":
    main()
