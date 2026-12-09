"""Bundle the app into one self-contained HTML file (handy for hosting on a single page).

    python tools/bundle.py            ->  dist/cuemanager.html
"""
import re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / 'index.html').read_text(encoding='utf8')
css = (root / 'css/styles.css').read_text(encoding='utf8')
html = re.sub(r'<link rel="stylesheet" href="css/styles.css">', lambda m: f'<style>\n{css}</style>', html)
def inline(m):
    return '<script>\n' + (root / m.group(1)).read_text(encoding='utf8') + '</script>'
html = re.sub(r'<script src="(js/[^"]+)"></script>', inline, html)
out = root / 'dist'; out.mkdir(exist_ok=True)
(out / 'cuemanager.html').write_text(html, encoding='utf8')
print('wrote', out / 'cuemanager.html', len(html) // 1024, 'KB')
