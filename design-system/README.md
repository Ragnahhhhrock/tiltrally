# Tilt Race

**A toy rally world seen through a tilt-shift lens.** Everything should look like a tabletop model photographed with a tilted lens: one sharp band where the action is, soft focus above and below, saturated flat colours, chunky hard shadows. The interface is the box the toy came in: deep night navy, chalk white, one loud signal orange, and kerb stripes.

![Home screen](/_blob/99ffb1a19362d73eb1463110ac63ef04)

## Principles

1. **Miniature first.** The world is a model. Use the tilt-shift tokens (`tiltshift-band`, `tiltshift-falloff`, `tiltshift-blur`) for every rendered view so the sharp band tracks the player's car. Never blur UI.
2. **Flat, saturated, lit.** Low-poly shapes with flat Lambert shading, no textures except road surfaces (`gravel`, `ice`). Push colour with `tiltshift-saturation` and `tiltshift-contrast`, darken corners with `tiltshift-vignette`.
3. **Toy hardness.** Raised controls cast a hard offset shadow (`toy-drop`, `signal-drop`), never a blurred one. Pressing a button moves it down into its shadow.
4. **One action colour.** `signal` means "go". A screen has at most one signal button; secondary actions are ghost buttons (chalk outline).
5. **Kerbs as punctuation.** The red/white kerb stripe (`kerb-red` + `chalk`, 14px stripes) separates a hero from its controls and sits under screen titles. Never as a background fill.
6. **Readable at arm's length.** Players hold a phone and steer with thumbs: text 13px minimum, buttons 44px minimum, numbers in `display`.

## Colour

The UI never changes between day and night; the world does. `night-900` is the ground of every screen and HUD pill (`panel` over the world). `chalk` is the text. `gold` marks labels and the leader. World colours (`sky`, `grass`, `tarmac`, `gravel`, `ice`) have a day and a night value; the game blends through dusk orange between them, and `headlight` comes on as the light fades.

Contrast: chalk on night-900 is 15:1. Night-900 on gold is 11:1. Chalk on signal is 3.2:1, so signal buttons carry only 24px display type.

## Type

- **Bungee** (`display`) is the voice: the logo, screen titles, buttons, big HUD numbers, banners and car names. Always upper case except car names. Pair titles with a `signal-deep` 4px offset text shadow.
- **Barlow Condensed** (`ui`) does everything else: help text, table names, labels. Labels are 13px, 800 weight, tracked 2px, in `gold`.

## Layout

Phone portrait first. Screens stack centred blocks with `space-6` between them and at least `space-4` gutters plus the safe-area inset. HUD: position top-left, timer top-centre, stage/weather/surface top-right, pause under position, steering pads bottom-left and right (`radius-lg`).

## Camera and the tilt-shift effect

The world is drawn with an orthographic camera at `camera-elevation`, yawed by `camera-yaw`. A two-pass post effect then:

1. blurs each pixel by `smoothstep(band, band + falloff, |y - focus|) * blur`, horizontally then vertically (9 taps, Gaussian weights);
2. on the second pass mixes towards grey by `tiltshift-saturation`, applies `tiltshift-contrast`, multiplies by the vignette, and tints cooler at night.

![Mountain pass by day](/_blob/0d9833a75677d97a012c7bd501a51b7a)

## Iconography and imagery

No icon font. Arrows are plain ◀ ▶ glyphs; weather uses emoji in the HUD only. The logo is a gold, rounded badge tilted -8° with a black switchback road, a chalk centre line and a signal-orange car, next to the Bungee wordmark (assets: Logos). Imagery is always the game itself: the home hero is a live render of the chosen car, front three-quarter view, sliding through a gravel hairpin with fans behind.

## Voice

Short, loud, encouraging. Rally fan placards set the tone: FLAT OUT!, SEND IT!, NO BRAKES!. Instructions stay plain: "Hold ◀ ▶ to steer, both to brake."

![Ice stage with fans](/_blob/eeb4b888da1838b02dc5885e6fea5363)
