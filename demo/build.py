"""Builds dqvouch's live demo: the interface as `pip install dqvouch` ships it (src/dqvouch/static) with demo/demo.js
answering its requests in the browser from a recorded run (demo/recording.js, made by demo/record.py). The result is a
folder of plain files for any static host (the portfolio serves it at /porfolio/dqvouch-demo/).

usage: python demo/build.py [out folder]   (default: demo/dist)
"""

import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATIC = HERE.parent / "src" / "dqvouch" / "static"
MARK = "GENERATED.txt"  # a folder this script made: safe to empty before building it again
DEMO_FILES = ("recording.js", "replay.js", "demo.js")

STYLE = """    <style>
      .demo-bar { display: flex; flex-wrap: wrap; justify-content: center; gap: 2px 12px; padding: 7px 16px;
        font: 13px/1.4 system-ui, sans-serif; text-align: center; color: var(--text);
        background: color-mix(in srgb, var(--accent) 14%, var(--bg));
        border-bottom: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
      .demo-bar a { color: var(--accent); font-weight: 600; white-space: nowrap; }
    </style>
"""

BAR = """    <div class="demo-bar" role="note">
      <span>🧪 Live demo: a real dqvouch run on a fictional database, recorded. The model's answers are Gemini's own. Nothing leaves this page.</span>
      <a href="https://github.com/FuzzyLaDuzzy/dqvouch">Get dqvouch →</a>
    </div>
"""

# the card a link to the demo gets on LinkedIn and in chats; the image is the portfolio's, so its address is absolute
META = """    <meta name="description" content="dqvouch's real interface on a fictional database: an LLM proposes data quality tests, code validates them, you vouch for them. Nothing to install, nothing leaves the page.">
    <meta property="og:type" content="website">
    <meta property="og:title" content="dqvouch · live demo">
    <meta property="og:description" content="An LLM proposes data quality tests, code validates them, you vouch for them. Step through a real run, nothing to install.">
    <meta property="og:url" content="https://fuzzyladuzzy.github.io/porfolio/dqvouch-demo/">
    <meta property="og:image" content="https://fuzzyladuzzy.github.io/porfolio/projects/dqvouch-poster.jpg">
    <meta property="og:image:width" content="1280">
    <meta property="og:image:height" content="800">
    <meta name="twitter:card" content="summary_large_image">
"""


def replace_once(text: str, old: str, new: str) -> str:
    if text.count(old) != 1:
        raise SystemExit(f"index.html changed: expected {old!r} once, found it {text.count(old)} times")
    return text.replace(old, new)


def page() -> str:
    html = (STATIC / "index.html").read_text(encoding="utf-8").replace("\r\n", "\n")
    html = replace_once(html, 'href="/icon.svg"', 'href="icon.svg"')
    if not re.search(r'"/assets/', html):
        raise SystemExit("index.html changed: no /assets/ script or style to make relative")
    html = html.replace('"/assets/', '"assets/')  # wherever the folder is served from
    html = replace_once(html, "<title>dqvouch</title>",
                        '<title>dqvouch · live demo</title>\n    <meta name="robots" content="noindex">')
    html = replace_once(html, "  </head>", META + STYLE + "  </head>")
    html = replace_once(html, '<div id="app"></div>', BAR.lstrip() + '    <div id="app"></div>')
    # module scripts run in the order of the page: the demo answers the app's requests from its first one
    app = re.search(r'    <script type="module"[^>]*src="assets/index-[^"]+\.js"></script>\n', html)
    if not app:
        raise SystemExit("index.html changed: the app's script was not found")
    return html.replace(app.group(0), '    <script type="module" src="demo/demo.js"></script>\n' + app.group(0))


def build(out: Path) -> None:
    if out.exists():
        if any(out.iterdir()) and not (out / MARK).exists():
            raise SystemExit(f"{out} isn't empty and wasn't made by this script: choose another folder")
        shutil.rmtree(out)
    shutil.copytree(STATIC, out, ignore=shutil.ignore_patterns("index.html"))
    for css in (out / "assets").glob("*.css"):  # fonts next to the stylesheet, not at the site's root
        css.write_text(css.read_text(encoding="utf-8").replace("/assets/", "./"), encoding="utf-8", newline="\n")
    (out / "demo").mkdir()
    for name in DEMO_FILES:
        shutil.copy2(HERE / name, out / "demo" / name)
    (out / "index.html").write_text(page(), encoding="utf-8", newline="\n")
    (out / MARK).write_text("Made by demo/build.py in github.com/FuzzyLaDuzzy/dqvouch: build it again there, "
                            "don't edit it here.\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "dist"
    build(target.resolve())
    size = sum(f.stat().st_size for f in target.rglob("*") if f.is_file())
    print(f"demo built in {target} ({size // 1024} KB)")
