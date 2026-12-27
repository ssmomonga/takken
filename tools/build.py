"""解説（au/<年度回>.txt）と問題文（extract.py）から app/questions.json・app/past.json を作る。
使い方: python3 build.py          … 検査して書き出す（au/ にある全部の回）
        python3 build.py --check  … 検査だけ
正誤は公式の正解番号と照合する。合わなければ書き出さない。書式は AUTHORING.md。"""
import glob, json, os, re, sys
from extract import parse, answers, HERE, KANA
APP = os.path.join(HERE, '..', 'app')
SUBS = {'A': 14, 'B': 8, 'C': 8, 'D': 13, 'E': 5}
NUM = {'一つ': 1, '二つ': 2, '三つ': 3, '四つ': 4, 'なし': 0}
STEMS = os.path.join(HERE, 'stems.json')   # 問題文を差し替える問題（下線付きの文章など、記述が本文に埋め込まれているもの）
err = []


def read_au(ym):
    out, q, limb = {}, None, None
    for ln, line in enumerate(open(os.path.join(HERE, 'au', ym + '.txt'), encoding='utf-8').read().split('\n'), 1):
        if m := re.match(r'@(\d+) ([A-E]\d+)((?: \w+)*)$', line):
            q = {'sub': m[2], 'opts': m[3].split(), 'S': '', 'N': '', 'limbs': []}; limb = None
            if int(m[1]) in out: err.append(f'{ym} {ln}行: 問{m[1]} が2回ある')
            out[int(m[1])] = q
        elif line[:2] in ('S ', 'N ') and limb is None: q[line[0]] = line[2:].replace('\\n', '\n')
        elif m := re.match(r'([1-6]) ([ox-])$', line):
            limb = {'n': int(m[1]), 'ok': {'o': True, 'x': False, '-': None}[m[2]], 'T': '', 'L': '', 'was': None, 'e': []}
            q['limbs'].append(limb)
        elif limb is not None and not limb['e'] and line[:2] == 'T ': limb['T'] = line[2:]
        elif limb is not None and (m := re.match(r'L:([ox]) (.+)', line)): limb['was'], limb['L'] = m[1] == 'o', m[2]
        elif limb is not None: limb['e'].append(line)
        elif line.strip(): err.append(f'{ym} {ln}行: 書式が分からない行: {line[:30]}')
    return out


def build(ym):
    d, ans, au = parse(ym), answers(ym), read_au(ym)
    fix = json.load(open(STEMS, encoding='utf-8')) if os.path.exists(STEMS) else {}
    Q, P = [], []
    if sorted(au) != list(range(1, 51)): err.append(f'{ym}: 解説が50問そろっていない')
    for n in sorted(au):
        a, x, key = au[n], d[n], ans[n]
        qid = f'{ym}-k{n:02d}'; e = lambda m: err.append(f'{qid}: {m}')
        stem = fix.get(qid, x['stem'])
        special = next((k for k in ('cnt', 'combo') if k in a['opts']), None)
        neg = bool(re.search(r'(誤っている|違反する|不適当な|不適切な|掲げられていない)もの', stem))
        kind = special or ('calc' if 'calc' in a['opts'] else 'neg' if neg else 'pos')
        L, items = a['limbs'], x['items']
        texts = items if special and items else x['choices'] if not special else [''] * len(L)
        # 検査
        cat = a['sub'][0]
        if int(a['sub'][1:]) > SUBS[cat]: e('分類コードが範囲外')
        if [l['n'] for l in L] != list(range(1, len(texts) + 1)): e(f"肢の数が合わない（解説 {len(L)}・問題文 {len(texts)}）")
        if len(x['choices']) != 4: e('選択肢が4つでない')
        if not a['S'] and 'own' not in a['opts']: e('S（一問一答の設問）が無い')
        then = [l['was'] if l['was'] is not None else l['ok'] for l in L]   # 試験当時の正誤
        want = not neg
        if special == 'cnt':
            c = [NUM.get(t) for t in x['choices']]
            lo = sum(t is want for t in then); hi = lo + then.count(None)
            if [i + 1 for i, v in enumerate(c) if v is not None and lo <= v <= hi] != key: e(f'個数が公式正解と合わない（{lo}〜{hi}個、正解 {key}、選択肢 {c}）')
        elif special == 'combo':
            hit = {KANA[i] for i, t in enumerate(then) if t is want}
            if [i + 1 for i, t in enumerate(x['choices']) if set(re.findall('[ア-カ]', t)) == hit] != key: e(f'組合せが公式正解と合わない（{hit}、正解 {key}）')
        elif [i + 1 for i, t in enumerate(then) if t is want] != (key if len(key) < 4 else []): e(f'正誤が公式正解と合わない（{then}、正解 {key}）')
        base = {'id': '', 'year': int(ym[:4]), 'round': int(ym[4:]), 'q': n}
        calc, own_only = 'calc' in a['opts'], 'own' in a['opts']
        limbs = []
        for l, t in zip(L, texts):
            ex = '\n'.join(l['e']).strip(); stmt = l['T'] or t; lid = f"{qid}-{l['n']}"
            if not stmt: e(f"{l['n']}: 肢の文が無い")
            if not ex: e(f"{l['n']}: 解説が無い")
            if ex.count('**') % 2: e(f"{l['n']}: ** が閉じていない")
            if (l['was'] is not None) and l['was'] == l['ok']: e(f"{l['n']}: L: の当時の正誤が今と同じ")
            limbs.append({**base, 'id': lid, 'limb': l['n'], 'cat': cat, 'sub': a['sub'], 'stem': a['S'], 'stmt': stmt, 'answer': l['ok'],
                          'expl': ex, 'law': l['L'], 'kind': kind, 'calc': calc})
        if not own_only: Q += [l for l in limbs if l['answer'] is not None]
        if any(l['was'] is not None for l in L): continue   # 法改正で正誤が変わった肢を含む問題は、過去問（4択）に入れない
        p = {**base, 'id': qid, 'cat': cat, 'sub': a['sub'], 'kind': kind, 'calc': calc, 'stem': stem, 'items': items if special else [],
             'choices': x['choices'], 'answer': key[0], 'limbs': [l['id'] for l in limbs]}
        if key[1:]: p['alt'] = key[1:]   # 公式に複数の番号が正解とされた問題の、2つ目以降の正解
        if a['N']: p['note'] = a['N']
        if own_only or None in then: p['own'] = [{k: l[k] for k in ('stmt', 'answer', 'expl', 'law')} for l in limbs]
        P.append(p)
    return Q, P


Q, P = [], []
for f in sorted(glob.glob(os.path.join(HERE, 'au', '*.txt')), reverse=True):
    a, b = build(os.path.basename(f)[:-4]); Q += a; P += b
    print(os.path.basename(f), '一問一答', len(a), '過去問', len(b))
if err: raise SystemExit('\n'.join(err) + f'\nエラー {len(err)}件。書き出していません')
if '--check' not in sys.argv:
    for name, v in (('questions', Q), ('past', P)):
        with open(os.path.join(APP, name + '.json'), 'w', encoding='utf-8') as o:
            o.write('[\n' + ',\n'.join(json.dumps(x, ensure_ascii=False, separators=(',', ':')) for x in v) + '\n]\n')
print('エラー0件')
