import json, sys, os
root = sys.argv[1]; res = []
for c in ['jumpa', 'jumpb', 'jumpc', 'jumpd']:
    m = json.load(open(f'{root}/{c}/meta.json')); a = [x[0] for x in m]
    if 1 in a: s = a.index(1); n = sum(a); res.append((n, c, max(0, s - 4)))
res.sort(reverse=True); print(res)
json.dump({'JUMP1': [res[0][1], res[0][2], 0.75], 'JUMP2': [res[1][1], res[1][2], 0.75]}, open(sys.argv[2], 'w'))
