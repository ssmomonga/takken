"""公開せずに見本を確認するための、1つの HTML ファイルを作る（データ・CSS・JS を中に入れる。Firebase とオフライン機能は使わない）。
使い方: python3 preview.py 出力先.html"""
import os, re, sys
APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app')
rd = lambda p: open(os.path.join(APP, p), encoding='utf-8').read()
safe = lambda s: s.replace('</', '<\\/')
html = re.sub(r'<link[^>]*href="style\.css"[^>]*>', lambda m: '<style>' + rd('style.css') + '</style>', rd('index.html'))
data = ('<script>{const D={"questions.json":' + safe(rd('questions.json')) + ',"past.json":' + safe(rd('past.json')) + '};const f=window.fetch;'
        'window.fetch=(u,o)=>D[u]?Promise.resolve(new Response(JSON.stringify(D[u]))):f(u,o);}</script>')
n = 0
def js(m):
    global n; n += 1
    return (data if n == 1 else '') + '<script>' + rd(m[1]).replace('</script', '<\\/script') + '</script>'
html = re.sub(r'<script src="(js/[\w.]+)"></script>', js, html)
if n < 6 or '<style>' not in html: raise SystemExit('index.html の形が想定と違う')
open(sys.argv[1], 'w', encoding='utf-8').write('<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' + html + '</body></html>')
print(sys.argv[1], os.path.getsize(sys.argv[1]), 'バイト')
