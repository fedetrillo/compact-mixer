# Compact Mixer for LUNA

Mix 80+ channels without scrolling. A narrow floating mixer where every fader is also its meter.
Open any channel in a side panel with its EQ curve read straight from your plugins, its inserts
coloured by kind with their main knobs, gain reduction and output level. Group and colour tracks
by name in one click, recall mix snapshots, and reach Cue Mixes from the toolbar.

<p>
  <img src="docs/screenshot.png" alt="Compact Mixer: narrow strips and the channel panel with EQ curve, inserts and compressor" width="900">
</p>

## Features

- **The fader is the meter.** Each lane shows the audio level on LUNA's own meter scale
  (0 dBFS at the top, then −3, −6 … −21, −27, −36, −46, −60 evenly spaced) as one continuous
  green-to-red gradient with held-peak lines. The fader is a thin white line across it: drag
  anywhere on the lane to move it (no jump), double-click for 0 dB, arrow keys to nudge. The
  number under the lane is the fader value; the number above is the highest level since you
  last clicked it.
- **dB ruler** on the left, labelled AUDIO dBFS and lined up with every lane. Hover any lane to
  read the level at the pointer.
- **Two strip widths** (the ⇔ button), with mute and solo on every track, bus and folder, and
  the Main Output pinned on the right.
- **Wide strips.** The selected channel, and any channel you pin (the pin appears on hover),
  open wide with its inserts, a small EQ curve, sends and pan. Click anywhere outside the
  channels, or press Esc, and they are all narrow again.
- **Channel panel.** The panel button on a wide channel docks it on the right, larger, with
  everything below; × closes it. The Main Output opens the same way (click its name).
- **EQ curves from your plugins.** The curve is read automatically from real EQs and channel
  strips (Pro-Q-style "Band N" EQs, Pultecs, API Vision, Manley Massive Passive, Millennia,
  LA-6176, Century, LUNA Channel, Claro and more), with nothing to map. Each band has its own
  colour: drag a point to change it, right-click it for its type, on/off or 0 dB, or type
  values in the band cards under the curve (2.5k, -3, 0.7). ⤢ opens a large EQ.
- **Inserts coloured by kind:** EQ green, dynamics blue, modulation purple, reverb red, delay
  yellow, saturation orange. The LED shows whether the plugin is on or bypassed (read from the
  plugin), ≡ shows or hides its knobs below, and dragging a tile changes the order in LUNA.
- **Knobs on their own.** Each plugin shows its useful controls (threshold, ratio, attack,
  release, make-up and mix on a compressor; decay and pre-delay on a reverb…) and follows the
  model in use (1176 / LA2A, 550 / 560). Right-click → Choose knobs… to pick others.
- **Gain reduction and OUT.** Compressors show an estimated gain-reduction meter (LUNA does not
  report it, so it is a guide) and, with threshold and ratio, their curve. OUT shows the level
  leaving the plugins, with a peak that turns red from 0 dBFS.
- **Filter** by name (commas for alternatives: `vox, gtr`), by kind (Audio, Inst, Bus, Cue;
  Option-click a kind to show only it) and by track colour.
- **S / M** clear every solo or unmute every channel, as one undo step.
- **Move channels** in LUNA's own track order with the ◀ ▶ buttons on a wide strip, or
  Option+←/→ for the selected channel.
- **Transport bar:** return to zero, back/forward one bar, stop, play, record, loop, position,
  tempo and time signature.
- **Mix snapshots:** save the mix (faders, mutes, solos, pans and send levels) under a name and
  recall it with a click, as one undo step. Each snapshot shows how many values differ from
  the mix now. Kept on this computer, per session.
- **By name:** group the faders and colour the tracks by their names (drums, bass, guitars,
  keys, vocals, FX). Offered once in a session without groups, and always from the button.
- **Cues** opens and closes [Cue Mixes](https://github.com/fedetrillo/cue-mixes), the session's
  headphone mixes.
- **Fader groups 1-8:** click the slim chip under a channel's fader to put it in a group.
  Dragging any fader of a group moves the others by the same dB, keeping their balance. Mute,
  solo and Option/Alt-click or double-click (back to 0 dB) also act on the whole group. Hold
  Option/Alt while dragging to move one fader alone; the Groups button suspends every group.
- **Look (◐ in the toolbar):** dark or grey theme, the add-on's colour (yellow, orange, red, green, blue, pink or purple), and how much of each channel's colour fills
  its strip (0-60%).
- **Channel colours:** click a strip's colour bar, or right-click its name, to pick one of 24
  colours. With several channels selected, they all take it, as one undo step.
- **Folders:** channels inside a folder carry a band in the folder's colour, one per level of
  nesting. The folder's ▾ button (on narrow and wide strips) hides what is inside it here (LUNA is not changed); ▸ shows
  how many channels it holds. A search still finds channels inside a collapsed folder.
- **Add plugins and sends** from a wide strip or the panel. "+ Plugin" opens a browser with the plugins LUNA
  offers for that insert, by category; type to search. "+ Send" lists the session's buses, or
  makes a new one with the name you type; the send starts at -inf. A new plugin goes at the end of the chain. Drag an insert onto another to change the order, or
  right-click it to move it up or down, replace, bypass or remove it, and a send to move it to another bus or remove it.
- **A / B** in the transport bar switches your speakers together with the
  [AB Monitor](https://github.com/fedetrillo/ab-monitor) Add On: A is the Main Output, B the cue
  that AB Monitor's MIX folder sends to. Both Add Ons follow each other. The buttons wake up once
  MIX is prepared in AB Monitor.
- **LUNA Mixer** shows LUNA's own Mixer and folds this window to a thin bar; **Compact Mixer**
  unfolds it again.

Every fader, pan and send drag is one undo step in LUNA.

## Quick guide

The first time it opens, a short guide walks you through the window, in the language you choose
first (English, Español, Català, Français, Deutsch, Italiano or Português). The **Guide** button in
the transport bar brings it back whenever you need it.

## Updates

The top bar shows the name and version. New versions arrive through LUNA's Add On
marketplace, which tells you when there is an update.

## Manual

The user manual, in English and Spanish with screenshots:
[docs/Compact-Mixer-Manual.pdf](docs/Compact-Mixer-Manual.pdf). It is also attached to each release.

## Support

If something does not work as expected, Alt-click the version number at the top of the window:
it copies a short report to paste in a message to fedetrillo@gmail.com.

## Install

Requires LUNA 3.1.2 or later. Install it from LUNA's Add On marketplace, or download
`compact-mixer.lunaaddon` from the latest release and double-click it. Then open a session and
choose **Add Ons > Windows > Compact Mixer**.

## En español

Un mezclador estrecho para sesiones grandes de LUNA, en una ventana flotante: más de 80 pistas
en una pantalla. Cada carril es fader y medidor a la vez, en la escala de audio de LUNA. Abre
cualquier canal en un panel lateral con la curva de EQ leída de tus plugins (arrastra los puntos
de colores o escribe los valores), los insertos coloreados por tipo con sus knobs principales,
reducción de ganancia estimada y nivel de salida. Agrupa y colorea pistas por nombre, guarda
snapshots, abre Cue Mixes desde la barra y vuelve al mezclador de LUNA con un botón.

## Licence

Copyright (c) 2026 Fede Trillo. All rights reserved. Free to install and use in LUNA; the code
may not be copied, modified or redistributed. See [LICENSE](LICENSE). The bundled LUNA Builder
SDK is Universal Audio's, under the Apache License 2.0: see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Contact: fedetrillo@gmail.com
