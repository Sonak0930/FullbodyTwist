"""Replace the horizontal pre-rendered SVG in index.html with the vertical one."""
import re

with open('docs/onbi_walkthrough/index.html', 'r') as f:
    html = f.read()

# Read the new vertical SVG
with open('docs/onbi_walkthrough/media/flowchart_vertical.svg', 'r') as f:
    new_svg = f.read()

# The old SVG starts with <svg id="s4fsvg" and ends with </svg>
# It's inside <div class="fv">...</div>
# Pattern: <svg id="s4fsvg" ... </svg> (the massive inline SVG)
old_svg_pattern = r'<svg id="s4fsvg"[^>]*>.*?</svg>'
match = re.search(old_svg_pattern, html, re.DOTALL)
if not match:
    print("ERROR: Could not find old SVG")
    exit(1)

print(f"Found old SVG: {len(match.group())} chars at position {match.start()}")
print(f"New SVG: {len(new_svg)} chars")

# Replace
html = html[:match.start()] + new_svg + html[match.end():]

with open('docs/onbi_walkthrough/index.html', 'w') as f:
    f.write(html)

print("SVG replaced successfully!")
