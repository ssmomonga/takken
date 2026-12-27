"""GitHub Pages 用に app/ を _site/ へコピーし、index.html に文書の骨組みを付ける。

app/index.html には doctype・viewport などを書いていない。無いままだとスマホでパソコン幅（約980px）に
縮小表示されるので、ここで骨組み（viewport-fit=cover・セーフエリアの余白・基本のリセット）を付けて配信する。
あわせて、sw.js の /*FIGS*/ を app/figs/ の図の一覧に置き換える（オフラインで図も出せるように）。
使い方: python3 tools/pages_wrap.py [出力先（既定 _site）]
"""
import shutil, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else root / "_site")
if out.exists(): shutil.rmtree(out)
shutil.copytree(root / "app", out)
body = (root / "app" / "index.html").read_text(encoding="utf-8")
head = """<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0f6670">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icons/icon-192x192.png" type="image/png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<style>
:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;font-size:14px;font-family:system-ui,-apple-system,sans-serif;overflow-x:hidden}
img{max-width:100%}
[hidden]{display:none!important}
</style>
</head>
<body>
"""
(out / "index.html").write_text(head + body + "\n</body>\n</html>\n", encoding="utf-8")
print(f"wrote {out}/index.html ({len(head)+len(body)} bytes)")
sw = out / "sw.js"
src = sw.read_text(encoding="utf-8")
assert src.count("/*FIGS*/") == 1, "sw.js に /*FIGS*/ が1つ必要"
figs = sorted(p.name for p in (out / "figs").glob("*.png")) if (out / "figs").is_dir() else []
sw.write_text(src.replace("/*FIGS*/", ", ".join(f'"./figs/{n}"' for n in figs)), encoding="utf-8")
print(f"sw.js: 図 {len(figs)} 枚")
