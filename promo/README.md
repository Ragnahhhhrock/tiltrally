# Promo video pipeline

Builds the 9:16 and 16:9 promo MP4s from real gameplay (outputs are not committed; copies live in the project files under promo/).

1. Serve the game: `python3 -m http.server 8765 --bind 127.0.0.1` in `public/`.
2. Capture footage (virtual clock + autopilot, one JPEG per frame at 30 fps). `clips-slide.json` holds the close-up (?zoom=1.8) hairpin, gravel and ice clips: `seek` teleports the race to just before that stretch.
   `node capture.js portrait out-p clips.json` and `node capture.js landscape out-l clips.json`
3. Music: track 1 (`public/music/track-1.m4a`) at 156.6 BPM; the cut grid starts on beat 47 (158.216 s), the drop lands on beat 55. `kick.py` / `grid.py` find the beat grid.
4. Edit list: `python3 edl.py portrait` / `landscape` (shots, super timings in beats).
5. Composite: serve this folder on port 8766, then `node render.js portrait rp` / `node render.js landscape rl` (compose.html draws footage, cut flashes, chromatic split, grade, centred synthwave supers and the tiltrally.com bar).
6. Encode: cut 22.45 s of track 1 from 158.2156 s with a 1.4 s fade-out, then
   `ffmpeg -framerate 30 -i rp/r%04d.jpg -i music.wav -c:v libx264 -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k -shortest out.mp4`

Fonts (SIL OFL, Google Fonts): Orbitron, Monoton, Audiowide, Mr Dafoe.

Close-up clip lists: `clips-slide.json`, `clips-bridges-slides.json`, `clips-orbits.json`, `clips-jumps.json`. Capture options: `zoom` and `orbit` (game test params ?zoom= / ?orbit=), `seek` (pin, pingravel, pinice, gravel, ice, jump, bridge) teleports to that stretch, `drift` points the nose into hairpins so the car slides, `lipAhead` starts a jump take just before the ramp. Each clip writes meta.json (per-frame [airborne, slip]); `python3 pickjumps.py out-p jumps-p.json` picks the airborne frames for the slow-motion JUMPS! shots.

## Thumbnails

`thumbnail/thumb.html` composes the video thumbnails over clean gameplay stills (`bgL.jpg`, `bgP.jpg`: the `slidet` hairpin clip captured with the HUD and speed pill hidden, deviceScaleFactor 1.5). Serve `promo/` on port 8767 with the path set so `thumb.html?v=L|P` loads, then `node thumbnail/shot.js` writes `thumbL@hd.png` (1920x1080, YouTube) and `thumbP.png` (1080x1920, Shorts/Reels/TikTok cover). Convert to JPG to stay under YouTube's 2 MB limit.
