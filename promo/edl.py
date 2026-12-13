import json, sys, os
orient = sys.argv[1]; root = 'out-p' if orient == 'portrait' else 'out-l'
BEAT = 0.38314423; A0 = 140.2078 + 47 * BEAT  # audio start (beat 47 of track 1)
FPS = 30
def T(b): return b * BEAT
# (beats, clip, start-frame)
plan = [  # (beats, clip, start frame[, end card]); clips with a 'speed' are dicts
 (4, 'orb1', 0), (4, 'slideg1', 40),
 (2, 'beach', 60), (2, 'orb2', 20),                                   # FLAT OUT
 (2, 'slidet', 0), (2, 'slideg1', 84), (2, 'slidei1', 100), (2, 'slidet', 105),  # HAIRPINS / SLIDE IT!
 (2, 'brs', 0), (2, 'bra', 40), (2, 'orb3', 0), (2, 'brg', 0),       # EPIC BRIDGES
 (2, 'JUMP1', 0), (2, 'JUMP2', 0),                                    # JUMPS! (slow motion on the air)
 (2, 'ice1', 20), (2, 'gravel1', 40),                                 # GRAVEL & ICE
 (2, 'pin2', 30), (2, 'citynight', 0),                                # NIGHT RUNS
 (1, 'slideg1', 100), (1, 'slidei1', 90), (1, 'orb1', 60), (1, 'slidet', 80),   # BEAT THE CLOCK
 (2, 'orb3', 60), (3, 'brc', 0),                                      # PLAY FREE IN YOUR BROWSER
 (9.6, 'ice1', 100, True),
]
supers = [
 (0, 4, 'title', 'TILT', None, None), (4, 8, 'title', 'TILT\nRALLY', 'arcade racer', None),
 (8, 12, 'chrome', 'FLAT\nOUT'), (12, 16, 'neon', 'HAIR\nPINS'), (16, 20, 'chrome', 'SLIDE\nIT!'),
 (20, 28, 'chrome', 'EPIC\nBRIDGES'), (28, 32, 'neon', 'JUMPS!'), (32, 36, 'chrome', 'GRAVEL\n&amp; ICE'),
 (36, 40, 'neon', 'NIGHT\nRUNS'), (40, 44, 'chrome', 'BEAT THE\nCLOCK'),
 (44, 49, 'chrome', 'PLAY FREE\nIN YOUR\nBROWSER'),
 (49, 58.6, 'title', 'TILT\nRALLY', 'play free now', None),
]
SPEED = {}
JUMPS = json.load(open(f'jumps-{orient[0]}.json'))
shots = []; b = 0
for p in plan:
    n, clip, f0 = p[0], p[1], p[2]
    if clip in JUMPS: clip, f0, SPEED[clip] = JUMPS[p[1]]
    nf = lambda c: len([f for f in os.listdir(f'{root}/{c}') if f.endswith('.jpg')]) if os.path.isdir(f'{root}/{c}') else 0
    if nf(clip) < 40: clip = 'meadow'
    mx = nf(clip) - 1
    shots.append(dict(t0=T(b), t1=T(b + n), clip=clip, f0=min(f0, mx - int(n*BEAT*FPS)), max=mx, end=len(p) > 3, shake=clip.startswith(('pin', 'gravel', 'ice', 'slide', 'jump')), speed=SPEED.get(clip, 1), zoom=1.45 if clip in SPEED else 1, dy=0.2 if clip in SPEED else 0, flash=0 if b == 0 else 0.9 if b in (8, 49) else 0.5))
    b += n
sup = []
for s in supers:
    d = dict(t0=T(s[0]), t1=T(s[1]), kind=s[2], text=s[3], anim='glitch' if s[2] == 'neon' else 'slam')
    if len(s) > 4 and s[4]: d['script'] = s[4]
    sup.append(d)
total = T(b)
json.dump(dict(fps=FPS, beat=BEAT, root=root, shots=shots, supers=sup, total=total, a0=A0), open(f'edl-{orient}.json', 'w'), indent=1)
print('total', total, 'audio start', A0)
