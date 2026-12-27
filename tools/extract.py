"""原本テキスト（txt/<年度回>.txt。pdftotext -layout の出力）から、問題文・記述・選択肢・公式の正解番号を抜き出す。
使い方: python3 extract.py 202601 [問番号…]   … 抜き出した結果を表示する（目視確認用）
文字を抜き出せる PDF 専用（日本語の対応表 poppler-data が必要）。画像だけの PDF は同じ書式の txt を別に作る。"""
import json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
Z = str.maketrans('０１２３４５６７８９', '0123456789')
KANA = 'アイウエオカ'


def clean(s):
    """行の折り返しと、組版のための空白を取り除く"""
    s = re.sub(r'\s*\n\s*', '', s)
    s = re.sub(r'(?<=[0-9])\s*m2', '㎡', s)
    s = re.sub(r'(?<=[0-9])\s+(k?m)\b', r'\1', s)
    s = re.sub(r'(?<=[^\x00-\x7F])[ \u3000]+(?=[^\x00-\x7F])', '', s)
    s = re.sub(r'(?<=[^\x00-\x7F])[ \u3000]+(?=[0-9A-Za-z(.,%])', '', s)
    s = re.sub(r'(?<=[0-9A-Za-z).,%])[ \u3000]+(?=[^\x00-\x7F])', '', s)
    return re.sub(r'\s+', ' ', s).strip()


def parse(ym):
    t = open(os.path.join(HERE, 'txt', ym + '.txt'), encoding='utf-8').read().replace('\f', '\n')
    t = re.split(r'(?m)^.*受\s*験\s*番\s*号.*$|◆\s*合[格否]判定基準', t[t.index('【問'):])[0]   # 表紙と、裏表紙から後ろを除く
    t = re.sub(r'(?m)^.*\.indd\s.*$', '', t)            # 組版の情報
    t = re.sub(r'(?m)^\s*\d{1,2}\s*$', '', t)           # ページ番号
    t = re.sub(r'(?m)^\s*以下の【\s*問[\s\S]*?解答しないでください。', '', t)   # 5問免除の案内
    parts = re.split(r'(?m)^\s*【\s*問\s*([0-9０-９]+)\s*】', t)
    out = {}
    for i in range(1, len(parts), 2):
        n, b = int(parts[i].translate(Z)), parts[i + 1]
        m = re.split(r'(?m)^[ \u3000]*([1-4１-４])(?:[ \u3000]{2,}(?=\S)|[ \u3000]*(?=「))', b)   # 番号の後は2つ以上空く（本文が「1 名以上」のように数字で始まる行と区別）
        # 選択肢は 1→2→3→4 の順に現れるものだけを採る（本文中の数字で始まる行を除く）
        head, ch, want = m[0], [], 1
        for k in range(1, len(m), 2):
            if int(m[k].translate(Z)) == want and want <= 4:
                ch.append(m[k + 1]); want += 1
            elif ch: ch[-1] += m[k] + m[k + 1]
            else: head += m[k] + ' ' + m[k + 1]
        if len(ch) == 1:   # 選択肢が1行に4つ並ぶ問題（個数・組合せ）
            ch = re.split(r'[ \u3000]+[2-4２-４][ \u3000]+', ch[0].strip())
        h = re.split(r'(?m)^[ \u3000]*([ア-カ])[ \u3000]+(?=\S)', head)
        stem, items = h[0], []
        for k in range(1, len(h), 2):
            if h[k] == KANA[len(items)]: items.append(h[k + 1])
            elif items: items[-1] += h[k] + h[k + 1]
            else: stem += h[k] + ' ' + h[k + 1]
        out[n] = {'stem': clean(stem), 'items': [clean(x) for x in items], 'choices': [clean(x) for x in ch]}
    return out


def answers(ym):
    """公式の正解番号 {問: [番号…]}。複数の番号を正解とする問題はリストに2つ以上入る"""
    f = os.path.join(HERE, 'answers.json')      # 正解番号表を文字として取り出せない回（画像で確認して書き写したもの）
    fixed = json.load(open(f, encoding='utf-8')) if os.path.exists(f) else {}
    if ym in fixed:   # [23] は複数の番号が正解、* は正解なし（全員正解）
        a = re.findall(r'\[\d+\]|[1-4*]', fixed[ym])
        if len(a) != 50: raise SystemExit(f'{ym}: answers.json の正解番号が50問分ない')
        return {i: [1, 2, 3, 4] if c == '*' else [int(x) for x in c.strip('[]')] for i, c in enumerate(a, 1)}
    t = open(os.path.join(HERE, 'txt', ym + '.txt'), encoding='utf-8').read().split('試験問題の正解番号')[1].translate(Z)
    t = t.split('※')[0]
    nums, ans = [], []
    for line in t.split('\n'):
        if '問' in line: nums += [int(x) for x in re.findall(r'問\s*(\d+)', line)]
        else: ans += re.findall(r'\d(?:又は\d)*', line)
    if nums != list(range(1, 51)) or len(ans) != 50:
        raise SystemExit(f'{ym}: 正解番号を読み取れない（問 {len(nums)}・正解 {len(ans)}）')
    return {n: [int(x) for x in a.split('又は')] for n, a in zip(nums, ans)}


if __name__ == '__main__':
    d, a = parse(sys.argv[1]), answers(sys.argv[1])
    only = [int(x) for x in sys.argv[2:]] or sorted(d)
    for n in only:
        q = d[n]
        print(f'\n[{n}] 正解{a[n]}  {q["stem"]}')
        for k, x in zip(KANA, q['items']): print(f'  {k} {x}')
        for k, x in enumerate(q['choices'], 1): print(f'  {k} {x}')
    bad = [n for n in range(1, 51) if n not in d or len(d[n]['choices']) != 4]
    print('\n問題数', len(d), '選択肢が4つでない問', bad)
