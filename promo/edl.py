import json, sys, os
orient = sys.argv[1]; root = 'out-p' if orient == 'portrait' else 'out-l'
BEAT = 0.38314423; A0 = 140.2078 + 47 * BEAT  # audio start (beat 47 of track 1)
FPS = 30
def T(b): return b * BEAT
# (beats, clip, start-frame)
plan = [
 (4, 'pin1', 0), (4, 'gravel1', 0),
 (2, 'beach', 60), (2, 'canyon', 0),                      # FLAT OUT
 (2, 'pin1', 40), (2, 'gravel1', 40),                     # HAIRPINS
 (2, 'gravel2', 20), (2, 'gravel1', 80),                  # GRAVEL
 (2, 'ice1', 20), (2, 'ice1', 80),                        # ICE
 (2, 'suspension', 70), (2, 'pin1', 100),                 # EPIC BRIDGES
 (2, 'pin2', 30), (2, 'citynight', 0),                    # NIGHT RUNS
 (1, 'gravel1', 120), (1, 'ice1', 120), (1, 'pin1', 70), (1, 'gravel2', 90),  # SLIDE IT!
 (2, 'gravel3', 0), (2, 'pin2', 90),                      # BEAT THE CLOCK
 (2, 'ice1', 50), (2, 'gravel2', 110),                    # HIGH SCORES
 (2, 'arch', 90), (3, 'pin1', 120),                       # PLAY FREE IN YOUR BROWSER
 (9.6, 'ice1', 100, True),
]
supers = [
 (0, 4, 'title', 'TILT', None, None), (4, 8, 'title', 'TILT\nRALLY', 'arcade racer', None),
 (8, 12, 'chrome', 'FLAT\nOUT'), (12, 16, 'neon', 'HAIR\nPINS'), (16, 20, 'chrome', 'GRAVEL'),
 (20, 24, 'neon', 'ICE'), (24, 28, 'chrome', 'EPIC\nBRIDGES'), (28, 32, 'neon', 'NIGHT\nRUNS'),
 (32, 36, 'chrome', 'SLIDE\nIT!'), (36, 40, 'chrome', 'BEAT THE\nCLOCK'), (40, 44, 'neon', 'HIGH\nSCORES'),
 (44, 49, 'chrome', 'PLAY FREE\nIN YOUR\nBROWSER'),
 (49, 58.6, 'title', 'TILT\nRALLY', 'play free now', None),
]
shots = []; b = 0
for p in plan:
    n, clip, f0 = p[0], p[1], p[2]
    if not os.path.isdir(f'{root}/{clip}') or len(os.listdir(f'{root}/{clip}'))<100: clip='meadow'
    mx = len(os.listdir(f'{root}/{clip}')) - 1
    shots.append(dict(t0=T(b), t1=T(b + n), clip=clip, f0=min(f0, mx - int(n*BEAT*FPS)), max=mx, end=len(p) > 3, shake=clip.startswith(('pin', 'gravel', 'ice')), flash=0 if b == 0 else 0.9 if b in (8, 49) else 0.5))
    b += n
sup = []
for s in supers:
    d = dict(t0=T(s[0]), t1=T(s[1]), kind=s[2], text=s[3], anim='glitch' if s[2] == 'neon' else 'slam')
    if len(s) > 4 and s[4]: d['script'] = s[4]
    sup.append(d)
total = T(b)
json.dump(dict(fps=FPS, beat=BEAT, root=root, shots=shots, supers=sup, total=total, a0=A0), open(f'edl-{orient}.json', 'w'), indent=1)
print('total', total, 'audio start', A0)
