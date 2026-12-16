# Changelog

## Unreleased

- **LUNA Builder SDK 3.1.3:** `vendor/luna.global.js` is now the 3.1.3 build (was 3.1.2). The manifest drops the unused `engines` field.
- **Bypass for every plugin:** the power button on a plugin tile now also bypasses plugins that have no IN/OUT of their own (some Apple AUs), by turning their power off. With SDK 3.1.3 the old call refuses those plugins.

## 1.5.1 — 2026-12-05

- Built on LUNA Builder SDK 3.1.2 Update 2: steadier connection to LUNA and its windows.
- New description in Universe.

## 1.5.0 — 2026-12-01

### Channel panel
- **Optional panel on the right:** open a wide channel's panel button to dock it on the right with its EQ, inserts, sends and pan; close it with ×. Closed, the selected channel opens wide in place, as before.
- **Back to narrow with one click:** click anywhere outside the channels (or press Esc) and no channel stays selected.
- **Main output** opens like any channel (click its name), with its inserts, EQ, knobs, gain reduction and OUT meter. It can sit left or right (Look menu).

### EQ curves from your plugins
- The curve is read automatically from real EQs and channel strips: Manley Massive Passive, API Vision (the 550 or 560 in use), Millennia NSEQ-2, LA-6176, Pultecs, MEQ-5, Century, LUNA Channel, MEqualizer, Sonnox Claro, FabFilter-style "Band N" EQs and more. Nothing to map by hand.
- **Coloured points, Pro-Q style:** each band has its colour and its own wash under a white sum curve, with dB and Hz scales. Drag a point to change it; right-click it for its type, on/off or 0 dB.
- **Band cards** under the curve, all in one row: frequency on top, gain and Q below. Click a value and type it (2.5k, -3, 0.7).
- An EQ switched off inside its plugin shows a flat grey curve.

### Inserts, knobs and dynamics
- **Colour by kind:** EQ green, dynamics blue, modulation purple, reverb red, delay yellow, saturation orange, on the tiles, their sections and the knob rings.
- **Knobs on their own:** each plugin shows its useful controls (threshold, ratio, attack, release, make-up, mix; decay and pre-delay on a reverb; drive and tone on a saturator) and follows the plugin and the model in use (1176 / LA2A, 550 / 560). Right-click → Choose knobs… to change them. An EQ with a curve shows no knobs unless you ask.
- **LED and ≡** on each tile: the LED shows on or bypassed, read from the plugin itself; ≡ shows or hides its controls below.
- **Gain reduction:** every compressor shows an estimated GR meter (a guide: LUNA does not report it); with threshold and ratio it is also drawn as a curve. A compressor switched off inside its plugin shows "GR off".
- **OUT meter** under the inserts: the level leaving the plugins, with a held peak that turns red from 0 dBFS.
- **Reorder inserts** by dragging tiles in the panel, matching the wide strip and LUNA.

### Session tools
- **By name:** group the faders and colour the tracks by their names (drums, bass, guitars, keys, vocals, FX). Offered once in a session with no groups, and always from the button.
- **Cues** button: opens and closes Cue Mixes, the headphone mixes of the session.
- Narrower strips with vertical names; folder strips with the fold button on its own row.
- New icon. The quick guide has a new step about inserts, EQ and dynamics.

### Under the hood
- When LUNA closes the window or quits, the Add On closes its connection and unloads, giving LUNA its memory back.
- Solid accent colours, without gradients; the guide's buttons fit in every language.

## 1.2.3 — 2026-11-26

- **Fixed on Windows:** LUNA on Windows sizes the page to the window's outer size, title bar and frame included, so the bottom 39 px and the right 16 px were hidden. The page now leaves that space out on Windows, so everything at the bottom and right edges shows in full.
- **Report:** Alt-click on the version copies a report and says so in the status bar.
- **Report copy:** Alt-click on the version now always says in the status bar that the report was copied. Where the system clipboard is blocked (seen on some Windows set-ups) it uses a fallback, and if that fails too it shows the report selected so you can copy it by hand.

## 1.2.2 — 2026-11-25

- Screenshots of the dark and grey themes in the package and the README, and a shorter
  description that starts with what it does for you.

## 1.2.1 — 2026-11-25

### Added
- **Quick guide:** the first time it opens, a short guide walks you through the window in the
  language you choose first (seven languages). The **Guide** button in the transport bar brings
  it back.

## 1.2.0 — 2026-11-24

### Changed
- **New look**, in line with the newer add-ons: rounded strips, lanes and buttons, grouped
  transport, gradient highlights, a clock in the add-on's colour and softer pop-ups. Same layout
  and density: as many channels fit on screen as before.

### Added
- **Colour:** pick the add-on's colour under the Look button (◐): yellow, orange, red, green,
  blue, pink or purple. It tints the selected strip, the fader caps, the EQ curve, pan and send
  sliders and the active buttons, and is remembered with the theme.

## 1.1.0 — 2026-11-21

### Added
- **Plugins from the wide strip:** "+ Plugin" opens the plugins LUNA offers for that insert, by
  category, with search. A new plugin goes at the end of the chain.
- **Arrange inserts:** drag an insert onto another, or right-click it to move it up or down,
  replace, bypass or remove it.
- **Sends from the wide strip:** "+ Send" lists the session's buses or makes a new one; the send
  starts at -inf. Right-click a send to move it to another bus or remove it.
- **Fader groups 1-8:** faders in a group move together by the same dB. Mute, solo and reset to
  0 dB (Option/Alt-click or double-click) act on the whole group. Option/Alt-drag moves one fader
  alone; the Groups button suspends every group.
- **Mix snapshots:** save the mix (faders, mutes, solos, pans, send levels) under a name and
  recall it with one click, as one undo step.
- **Folders:** channels inside a folder carry a band in its colour; a folder folds and unfolds
  on narrow and wide strips.
- **Channel colours:** click the colour bar or right-click a name to pick one of 24 colours,
  for every selected channel at once.
- **Look:** a grey theme beside the dark one, and strips tinted with their channel's colour
  (0-60%).
- **A/B** speaker switch in the transport bar, working together with the AB Monitor Add On.
- **Multi-select:** Cmd/Ctrl-click and Shift-click channel names.
- Name and version in the top bar.
- User manual in English and Spanish (docs/Compact-Mixer-Manual.pdf).

### Changed
- The fader line is a little thicker.
- Removing a plugin closes its window first, so LUNA does not stall.

## 1.0.0

- First release: narrow strips whose lane is fader and meter, wide strips with inserts, EQ
  view, sends and pan, pinning, transport bar, LUNA Mixer button, audio-scale dB ruler.
