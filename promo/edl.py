import json, sys, os
orient = sys.argv[1]; root = 'out-p' if orient == 'portrait' else 'out-l'
BEAT = 0.38314423; A0 = 140.2078 + 47 * BEAT  # audio start (beat 47 of track 1)
FPS = 30
def T(b): return b * BEAT
# (beats, clip, start-frame)
plan = [
 (4, 'meadow', 30), (4, 'beach', 0),
 (2, 'beach', 60), (2, 'canyon', 0),
 (2, 'arch', 0), (2, 'alpine', 0),
 (2, 'mtnday', 30), (2, 'gorge', 0),
 (2, 'suspension', 70), (2, 'gorge', 65),
 (2, 'citynight', 0), (2, 'desert', 85),
 (2, 'autumnrain', 30), (2, 'alpine', 60),
 (1, 'citynight', 70), (1, 'desert', 30), (1, 'beach', 95), (1, 'meadow', 90),
 (2, 'canyon', 60), (2, 'mtnday', 80),
 (2, 'arch', 90), (2, 'suspension', 110),
 (2, 'autumnrain', 80), (3, 'canyon', 100),
 (9.6, 'suspension', 110, True),
]
supers = [
 (0, 4, 'title', 'TILT', None, None), (4, 8, 'title', 'TILT\nRALLY', 'arcade racer', None),
 (8, 12, 'chrome', 'FLAT\nOUT'), (12, 16, 'chrome', '8\nSTAGES'), (16, 20, 'neon', 'HAIR\nPINS'),
 (20, 24, 'chrome', 'EPIC\nBRIDGES'), (24, 28, 'neon', 'NIGHT\nRUNS'), (28, 32, 'chrome', 'RAIN\n&amp; SNOW'),
 (32, 36, 'neon', 'SLIDE\nIT!'), (36, 40, 'chrome', 'BEAT THE\nCLOCK'), (40, 44, 'neon', 'HIGH\nSCORES'),
 (44, 49, 'chrome', 'PLAY FREE\nIN YOUR\nBROWSER'),
 (49, 58.6, 'title', 'TILT\nRALLY', 'play free now', None),
]
shots = []; b = 0
for p in plan:
    n, clip, f0 = p[0], p[1], p[2]
    if not os.path.isdir(f'{root}/{clip}') or len(os.listdir(f'{root}/{clip}'))<100: clip='meadow'
    mx = len(os.listdir(f'{root}/{clip}')) - 1
    shots.append(dict(t0=T(b), t1=T(b + n), clip=clip, f0=min(f0, mx - int(n*BEAT*FPS)), max=mx, end=len(p) > 3, flash=0 if b == 0 else 0.9 if b in (8, 49) else 0.5))
    b += n
sup = []
for s in supers:
    d = dict(t0=T(s[0]), t1=T(s[1]), kind=s[2], text=s[3], anim='glitch' if s[2] == 'neon' else 'slam')
    if len(s) > 4 and s[4]: d['script'] = s[4]
    sup.append(d)
total = T(b)
json.dump(dict(fps=FPS, beat=BEAT, root=root, shots=shots, supers=sup, total=total, a0=A0), open(f'edl-{orient}.json', 'w'), indent=1)
print('total', total, 'audio start', A0)
