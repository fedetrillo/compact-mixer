// Compact Mixer: logic with no DOM, so tests can exercise it against Luna.MockEngine.
//
// Functions take SDK objects (a Luna.Session, a Luna.Track or Luna.Bus) and return plain data,
// or perform an engine action. main.js turns the data into strips.

const KINDS = ['audio', 'instrument', 'bus', 'cue'];
/** Kinds shown until the user changes the filter: cue mixes stay out of the way. */
const DEFAULT_KINDS = ['audio', 'instrument', 'bus'];

const AddOnLogic = {
  KINDS,
  DEFAULT_KINDS,

  /**
   * 'master', 'folder', 'bus', 'cue', 'other', 'audio' or 'instrument'. Cue covers LUNA's cue,
   * headphone and talkback buses; 'other' (input, loopback) is never shown. MIDI matrix and
   * video tracks count as audio.
   */
  kindOf(ch) {
    if (ch instanceof Luna.Bus) {
      if (ch.isMaster) return 'master';
      const type = String(ch.busType.value ?? 'aux');
      if (type.startsWith('cue') || type === 'headphone' || type === 'talkback') return 'cue';
      if (type !== 'aux') return 'other';
      return ch.isFolder ? 'folder' : 'bus';
    }
    return ch.trackType.value === 'instrument' ? 'instrument' : 'audio';
  },

  /** The filter group a kind belongs to: folders filter with buses. */
  filterKind(kind) {
    return kind === 'folder' ? 'bus' : kind;
  },

  /** A packed ARGB colour (fact 27) as #rrggbb, or null when the channel has none. */
  cssColor(argb) {
    return typeof argb === 'number' ? `#${(argb & 0xffffff).toString(16).padStart(6, '0')}` : null;
  },

  /** Plain data for one channel. */
  info(ch) {
    return {
      id: ch.id,
      name: ch.name.value ?? ch.id,
      kind: AddOnLogic.kindOf(ch),
      color: AddOnLogic.cssColor(ch.color.value),
    };
  },

  /**
   * Every channel the mixer can show, in LUNA's own order (tracks, buses and folders mixed as
   * LUNA lists them, each folder followed by its contents), then cue mixes, then the master
   * last. LUNA's click and count-in tracks are left out.
   */
  channels(session) {
    const all = session.channelsInOrder.filter((ch) => !(ch instanceof Luna.Track) || !['click', 'count_in'].includes(ch.trackType.value));
    const kind = (ch) => AddOnLogic.kindOf(ch);
    return [
      ...all.filter((ch) => !['master', 'cue'].includes(kind(ch))),
      ...all.filter((ch) => kind(ch) === 'cue'),
      ...all.filter((ch) => kind(ch) === 'master'),
    ];
  },

  // ---- Moving a channel left or right, in LUNA's own order -----------------------------------

  /** Tracks, buses and folders can move; the master, cue mixes and system tracks cannot. */
  movable(ch) {
    if (ch instanceof Luna.Track && ['click', 'count_in'].includes(ch.trackType.value)) return false;
    return !['master', 'cue', 'other'].includes(AddOnLogic.kindOf(ch));
  },

  /**
   * Where `ch` goes to step once left (`dir` −1) or right (+1) past its neighbour among its
   * siblings (same folder; LUNA keeps each folder's contents together), counting only
   * siblings in `shownIds` when given, so a filtered view steps past what it shows. Returns
   * `{ after }` (a channel, or null for first) for Session.reorder, or null when it is
   * already at that end.
   */
  moveTarget(session, ch, dir, shownIds = null) {
    const folder = ch.folderUid.value ?? null;
    const sibs = session.channelsInOrder.filter((c) => AddOnLogic.movable(c) && (c.folderUid.value ?? null) === folder);
    const i = sibs.indexOf(ch);
    if (i < 0) return null;
    const shown = (c) => !shownIds || shownIds.has(c.id);
    if (dir < 0) {
      let p = i - 1;
      while (p >= 0 && !shown(sibs[p])) p--;
      if (p < 0) return null;
      return { after: p > 0 ? sibs[p - 1] : null };
    }
    let n = i + 1;
    while (n < sibs.length && !shown(sibs[n])) n++;
    if (n >= sibs.length) return null;
    return { after: sibs[n] };
  },

  /** Move `ch` one step left or right in LUNA (one undo step). Resolves false when it cannot. */
  async move(session, ch, dir, shownIds = null) {
    const target = AddOnLogic.moveTarget(session, ch, dir, shownIds);
    if (!target) return false;
    await session.reorder([ch], { after: target.after });
    return true;
  },

  /** The bar the playhead is in, from LUNA's location push; 1 until known. */
  currentBar(transport) {
    return transport.location.value?.bar_beat?.bar ?? 1;
  },

  /** An empty filter: shows everything. */
  emptyFilter() {
    return { query: '', kinds: [...DEFAULT_KINDS], color: null };
  },

  /** True when the filter hides nothing. */
  isEmptyFilter(f) {
    return !f.query.trim() && f.color === null && KINDS.every((k) => f.kinds.includes(k) === DEFAULT_KINDS.includes(k));
  },

  /**
   * Does a channel pass the filter? `query` is matched case-insensitively against the name;
   * commas separate alternatives ("vox, gtr" shows both). The master always passes, so the
   * main output stays in reach whatever is filtered.
   */
  matches(info, filter) {
    if (info.kind === 'master') return true;
    if (info.kind === 'other') return false;
    if (!filter.kinds.includes(AddOnLogic.filterKind(info.kind))) return false;
    if (filter.color !== null && info.color !== filter.color) return false;
    const terms = filter.query.toLowerCase().split(',').map((t) => t.trim()).filter(Boolean);
    if (terms.length === 0) return true;
    const name = info.name.toLowerCase();
    return terms.some((t) => name.includes(t));
  },

  /** The channels that pass `filter`, as SDK objects, in order. */
  filtered(session, filter) {
    return AddOnLogic.channels(session).filter((ch) => AddOnLogic.matches(AddOnLogic.info(ch), filter));
  },

  /**
   * The distinct colours of the channels whose kind the filter shows, in first-seen order, for
   * the colour buttons. Hidden kinds (cue mixes, by default) add no colour of their own.
   */
  colors(session, kinds = DEFAULT_KINDS) {
    const seen = [];
    for (const ch of AddOnLogic.channels(session)) {
      const c = AddOnLogic.cssColor(ch.color.value);
      if (c && kinds.includes(AddOnLogic.filterKind(AddOnLogic.kindOf(ch))) && !seen.includes(c)) seen.push(c);
    }
    return seen;
  },

  /** The solo control of a channel, or undefined when it has none (the master). */
  soloOf(ch) {
    return ch.controls.byId('solo') ? ch.controls.get('solo') : undefined;
  },

  /** The mute control of a channel's main output, or undefined. */
  muteOf(ch) {
    return ch.main.controls.byId('mute') ? ch.mute : undefined;
  },

  /** How many channels are soloed and muted, for the header buttons. */
  counts(session) {
    let soloed = 0;
    let muted = 0;
    for (const ch of AddOnLogic.channels(session)) {
      if (AddOnLogic.soloOf(ch)?.on) soloed++;
      if (AddOnLogic.muteOf(ch)?.on) muted++;
    }
    return { soloed, muted };
  },

  /** Clear every solo in the session, as one undo step. */
  async clearSolos(session) {
    await session.transaction('Clear all solos', async () => {
      for (const ch of AddOnLogic.channels(session)) {
        const solo = AddOnLogic.soloOf(ch);
        if (solo?.on) await solo.real.set(false);
      }
    });
  },

  /** Unmute every channel in the session, as one undo step. */
  async unmuteAll(session) {
    await session.transaction('Unmute all', async () => {
      for (const ch of AddOnLogic.channels(session)) {
        const mute = AddOnLogic.muteOf(ch);
        if (mute?.on) await mute.real.set(false);
      }
    });
  },

  // ---- The meter: an audio scale, as LUNA's own meters draw it ---------------------------------

  /** The gain fader's taper (LUNA's dB ↔ position table), for the fader line only. */
  taperOf(ch) {
    return ch.gain.taper.value ?? Luna.Taper.named('');
  },

  /**
   * A meter level in dBFS. The SDK documents levels as 0..1 with 1 at full scale; this reads
   * them as linear amplitude (0.5 ≈ −6 dBFS), as Luna.waveformPeak does for clip peaks.
   */
  levelDb(level) {
    return level > 0 ? 20 * Math.log10(level) : -Infinity;
  },

  /**
   * LUNA's meter scale: 0 dBFS at the top, then these marks evenly spaced down the meter (as on
   * LUNA's mixer: 3 dB steps to −21, then −27, −36, −46, −60), and silence at the bottom.
   */
  METER_MARKS: [0, -3, -6, -9, -12, -15, -18, -21, -27, -36, -46, -60],
  METER_FLOOR_DB: -80,

  /** Where a level in dBFS sits on the meter, 0 at the bottom and 1 (0 dBFS and above) at the top. */
  meterPos(db) {
    const M = AddOnLogic.METER_MARKS;
    const step = 1 / M.length;                   // −60 sits one step above the bottom
    if (!(db > AddOnLogic.METER_FLOOR_DB)) return 0;
    if (db >= 0) return 1;
    if (db <= M.at(-1)) return step * (db - AddOnLogic.METER_FLOOR_DB) / (M.at(-1) - AddOnLogic.METER_FLOOR_DB);
    for (let i = 0; i < M.length - 1; i++) {
      if (db <= M[i] && db >= M[i + 1]) {
        const top = 1 - i * step;
        return top - step * (M[i] - db) / (M[i] - M[i + 1]);
      }
    }
    return 0;
  },

  /** The dBFS at meter position `pos` (the inverse of meterPos), −Infinity at the bottom. */
  meterDb(pos) {
    if (pos <= 0) return -Infinity;
    if (pos >= 1) return 0;
    const M = AddOnLogic.METER_MARKS;
    const step = 1 / M.length;
    if (pos <= step) return AddOnLogic.METER_FLOOR_DB + (pos / step) * (M.at(-1) - AddOnLogic.METER_FLOOR_DB);
    const i = Math.min(M.length - 2, Math.floor((1 - pos) / step));
    const top = 1 - i * step;
    return M[i] - ((top - pos) / step) * (M[i] - M[i + 1]);
  },

  /** Where a meter level (0..1, 1 = full scale) sits on the meter. Over full scale stays at the top. */
  meterPosition(level) {
    return AddOnLogic.meterPos(AddOnLogic.levelDb(level));
  },

  /** A dB value for a readout: one decimal, a sign above zero, −∞ for silence. */
  formatDb(db) {
    if (db === -Infinity || db < -143) return '−∞';
    const r = Math.round(db * 10) / 10;
    return `${r > 0 ? '+' : ''}${r.toFixed(1)}`.replace('-', '−');
  },

  /**
   * The meter's colours as one continuous CSS gradient, bottom to top on the audio scale: green
   * fading to yellow-green by −18 dBFS, yellow at −9, orange at −3 and red at 0 dBFS.
   */
  meterGradient() {
    const at = (db) => `${(AddOnLogic.meterPos(db) * 100).toFixed(2)}%`;
    return `linear-gradient(to top, #1f9d4c 0%, #3cbf4f ${at(-36)}, #9ccf3a ${at(-18)}, #e9d53a ${at(-9)}, #f39a2b ${at(-3)}, #ec4a2f 99%, #d9263a 100%)`;
  },

  // ---- EQ curve ------------------------------------------------------------------------------

  /** Plugin categories and names that mean an equaliser. */
  EQ_RE: /\beq\b|equali[sz]|pultec|\bqi\b|filter|luna channel|channel strip|ssl.*channel|api 5[56]0|neve 10(73|81)|maag|precision eq|helios|harrison/i,

  /** A number from a parameter's display, with its unit applied ("1.2 kHz" → 1200), else undefined. */
  displayNumber(p) {
    const d = String(p.display?.value ?? '');
    const m = d.replace(',', '.').match(/[-+−]?\d+(\.\d+)?/);
    if (!m) return undefined;
    // "1.2 kHz", "8 k", "10 KCS" (kilocycles, as Pultecs label it) are thousands; "30 CPS" is Hz.
    return parseFloat(m[0].replace('−', '-')) * (/\d\s*k(\s*hz)?\b|khz|\d\s*kcs\b/i.test(d) ? 1000 : 1);
  },

  /**
   * A number from a parameter in its own units: the display when it holds a number (plug-ins
   * whose `real` is only a 0..1 position, as many VST3 and AU plug-ins publish, still show
   * "1.2 kHz" there), else `real`.
   */
  paramNumber(p) {
    const d = AddOnLogic.displayNumber(p);
    if (d !== undefined && Number.isFinite(d)) return d;
    const r = p.real.value;
    return typeof r === 'number' && Number.isFinite(r) ? r : undefined;
  },

  /**
   * What one plug-in parameter is to an EQ, from its name, id and display: `{ key, role, sign }`
   * with role `freq`, `gain`, `q`, `shape`, `hidden`, `bypass` or `enable`, and the band `key`
   * it belongs to (`b3`, `lf`, `hpf`, or the name with the role words taken out: "Peak 1",
   * "Low Mid"). `null` for anything else.
   */
  /** A parameter's name (or id) as words: "Ch1LoMidFreq" → "ch 1 lo mid freq", "Gain 2 (EQ 2)" → "gain 2 eq 2". */
  eqText(p) {
    const nm = String(p.name?.value ?? '');
    const raw = nm && !/^(parameter|param)$/i.test(nm) ? nm : String(p.id ?? '');
    return raw.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2').replace(/(\d)([A-Za-z])/g, '$1 $2')
      .toLowerCase().replace(/[-_.()/]/g, ' ').replace(/\s+/g, ' ').trim();
  },

  /**
   * The band a parameter belongs to, from its words: `e2b7` for "EQ 2 Band 7", `b3` for
   * "Band 3"/"(EQ 3)"/"B3", or `hpf`, `lpf`, `lmf`, `hmf`, `lf`, `mf`, `hf` by name.
   */
  eqKey(text) {
    let m = text.match(/\beq (\d+) band (\d+)\b/);
    if (m) return `e${m[1]}b${m[2]}`;
    m = text.match(/\bband (\d+)\b/) || text.match(/(?:\bb|\bbnd|\beq|\bpeak|\bnode|\bpoint|\bfilter|\bflt) (\d+)\b/);
    if (m) return `b${m[1]}`;
    if (/\b(hpf|hp|hi(gh)? ?pass|lo(w)? ?cut)\b/.test(text)) return 'hpf';
    if (/\b(lpf|lp|lo(w)? ?pass|hi(gh)? ?cut)\b/.test(text)) return 'lpf';
    if (/\b(lmf|lm|lo ?mid|low ?mid)\b/.test(text)) return 'lmf';
    if (/\b(hmf|hm|hi ?mid|high ?mid)\b/.test(text)) return 'hmf';
    if (/\b(lf|low|lo|bass)\b/.test(text)) return 'lf';
    if (/\b(mf|mid)\b/.test(text)) return 'mf';
    if (/\b(hf|high|hi|treble|air)\b/.test(text)) return 'hf';
    return null;
  },

  /**
   * The parameters to read an EQ from: one channel of a dual-channel EQ (Ch1/Ch2, "... 1"/"... 2"),
   * and of an EQ with several models in one plugin (API's 550 and 560 behind "EQ Type"), only the
   * model in use.
   */
  eqParamsInUse(params) {
    params = AddOnLogic.liveParams(params);
    const names = new Set(params.map((p) => String(p.name?.value ?? '')));
    let out = params.filter((p) => {
      const n = String(p.name?.value ?? ''), t = AddOnLogic.eqText(p);
      if (/^ch 2\b|\bch 2\b|\bchannel 2\b|\bright\b/.test(t)) return false;
      if (/ 2$/.test(n) && names.has(n.replace(/ 2$/, ' 1'))) return false;
      return true;
    });
    const typeP = params.find((p) => /\beq (type|model)\b/.test(AddOnLogic.eqText(p)));
    const model = String(typeP?.display?.value ?? '').match(/\b(\d{3})/)?.[1];
    if (model) out = out.filter((p) => { const lead = String(p.name?.value ?? '').match(/^(\d{3})\s/)?.[1]; return !lead || lead === model; });
    return out;
  },

  /**
   * Whether the EQ is switched off inside the plugin ("EQ On" = Off, "EQ" = Off, "EQ Bypass" =
   * "EQ Byp"): the curve is then flat whatever the bands say. Not the insert's own bypass.
   */
  eqDisabled(params) {
    for (const p of AddOnLogic.liveParams(params)) {
      const t = AddOnLogic.eqText(p), d = String(p.display?.value ?? '').trim().toLowerCase();
      if (/^eq( (on|in|enable|enabled|active|power))?$/.test(t) && /^(off|out|no|false|disabled?|bypass(ed)?)$/.test(d)) return true;
      if (/^eq (bypass|byp)$/.test(t) && /byp|^on$|bypass(ed)?|^yes$/.test(d) && !/\bin\b/.test(d)) return true;
    }
    return false;
  },

  /**
   * Whether the compressor is switched off inside the plugin: "Comp In" = Out, "Compressor" =
   * Off, "Dyn Bypass" = "Dyn Byp", "Lim In" = Off... (a channel strip's opto section switched out).
   */
  compDisabled(params) {
    for (const p of AddOnLogic.liveParams(params)) {
      const t = AddOnLogic.eqText(p), d = String(p.display?.value ?? '').trim().toLowerCase();
      if (/^(comp|compressor|dyn|dynamics|opto|leveler|lim|limiter|gr)( (on|in|enable|enabled|active|power))?$/.test(t) && /^(off|out|no|false|disabled?|bypass(ed)?)$/.test(d)) return true;
      // Looser: a two-way switch named after the dynamics section ("Opto Leveler In", "Comp
      // In/Out", "Leveler Bypass") that reads Out / Off / Byp.
      if (/\b(comp\w*|opto|level+er|dyn\w*|limit\w*|gr)\b/.test(t) && !/\b(ratio|attack|release|thresh\w*|gain|level|mix|amount|knee|freq|time)\b/.test(t.replace(/level+er/, ''))
        && /^(out|off|byp|bypass(ed)?|dyn byp|comp byp)$/.test(d)) return true;
      if (/^(comp|dyn|dynamics|lim) (bypass|byp)$/.test(t) && /byp|bypass(ed)?|^on$/.test(d) && !/\bin\b/.test(d)) return true;
    }
    return false;
  },

  /**
   * The parameters that belong to what the plugin is doing now: live ones only (LUNA can keep a
   * slot's controls from the plugin it held before), and, in a plugin with several models behind
   * a selector (LA-6176's "Dyn Mode" 1176 / LA2A, API's "EQ Type" 550L / 560L), only the model in
   * use: parameters named after another model are left out.
   */
  liveParams(params) {
    const live = params.filter((p) => p.initialized?.value !== null && p.initialized?.value !== false);
    const lead = (p) => String(p.name?.value ?? '').trim().split(/\s+/)[0].toLowerCase().replace(/-/g, '');
    const models = new Set(live.map(lead).filter((t) => /^(\d{3,4}[a-z]?|[a-z]{1,4}\d{1,4}[a-z]?)$/.test(t)));
    if (models.size < 2) return live;
    const sel = live.find((p) => {
      const opts = (p.displayValues?.value ?? []).map((v) => String(v).toLowerCase().replace(/[-\s]/g, ''));
      return opts.filter((o) => [...models].some((m) => o.startsWith(m))).length >= 2;
    });
    if (!sel) return live;
    const cur = String(sel.display?.value ?? '').toLowerCase().replace(/[-\s]/g, '');
    const on = [...models].find((m) => cur.startsWith(m));
    return on ? live.filter((p) => { const t = lead(p); return !models.has(t) || t === on; }) : live;
  },

  /** A parameter's name without a leading model ("1176 Atk" → "atk", "LA2A Gain" → "gain"). */
  bareName(p) {
    return String(p.name?.value ?? '').toLowerCase().replace(/^(\d{3,4}[a-z]?|[a-z]{1,4}-?\d{1,4}[a-z]?)\s+/, '').trim();
  },

  /** Whether a plugin's parameters describe EQ bands at all, even when none is in use (Claro with all its bands hidden). */
  eqReadable(params) {
    return AddOnLogic.eqParamsInUse(params).some((p) => AddOnLogic.eqRole(p)?.role === 'freq');
  },

  eqRole(p) {
    const name = String(p.name?.value ?? '');
    const text = AddOnLogic.eqText(p);
    const disp = String(p.display?.value ?? '');
    if (/\bslope\b/.test(text)) { const k = AddOnLogic.eqKey(text); return k ? { key: k, role: 'slope', sign: 1 } : null; }
    if (/\bshelf\b/.test(text) && /^(on|off)$/i.test(disp.trim())) { const k = AddOnLogic.eqKey(text); return k ? { key: k, role: 'shelf', sign: 1 } : null; }
    // Other modules of a channel strip (its reverb's low cut, its de-esser's frequency) are not EQ bands.
    if (/\b(reverb|verb|enhancer|de ?ess\w*|exciter|gate|expander|delay|tape|comp \d|comp\b|compressor|limiter|saturat\w*|harmonics?)\b/.test(text)) return null;
    // A pass filter switched by its frequency ("Lo Pass: OFF / 40 kHz", "Hi Pass: OFF / 16 Hz").
    if (/\b(lo(w)?|hi(gh)?) ?pass\b/.test(text) && !/\b(type|shape|slope)\b/.test(text)) return { key: AddOnLogic.eqKey(text) ?? 'hpf', role: 'freq', sign: 1 };
    if (/overshoot|channel|stereo|\bm ?s\b|dyn|thresh|attack|release|ratio|sidechain|key|solo|listen|link|auto|output|input|\bmix\b|drive|sat/.test(text) && !/type|shape/.test(text)) return null;
    let role;
    if (/hidden|\bhide\b/.test(text)) role = 'hidden';
    else if (/visible|\bshow\b/.test(text)) role = 'enable';
    else if (/bypass/.test(text)) role = 'bypass';
    else if (/enable|active|\bon\b|\bin\b|power|\bused\b/.test(text)) role = 'enable';
    else if (/type|shape|mode|kind|curve/.test(text) || /^(shelf|peak|bell|low shelf|high shelf|notch)$/i.test(disp.trim())) role = 'shape';
    else if (/freq|\bhz\b|\bf\b|cutoff|corner/.test(text)) role = 'freq';
    else if (/\bq\b|bandwidth|\bbw\b|width|reso/.test(text)) role = 'q';
    else if (/gain|boost|level|atten|\bcut\b/.test(text) && !/lo(w)? ?cut|hi(gh)? ?cut/.test(text)) role = 'gain';
    else if (/\d\s*k?hz\b/i.test(disp)) role = 'freq';
    else if (/\bdb\b/i.test(disp) && !/oct/i.test(disp)) role = 'gain';
    else if (/lo(w)? ?cut|hi(gh)? ?cut|\bhpf\b|\blpf\b/.test(text) && /\d\s*k?hz/i.test(disp)) role = 'freq';
    if (!role) return null;
    if (role === 'gain' && /\d\s*k?hz\b/i.test(disp)) role = 'freq';   // Pultec's "High Atten Sel": 10 kHz
    let key = AddOnLogic.eqKey(text);
    const num = /^(e\d+)?b\d+$/.test(key ?? '');
    if (!key) {
      // The name with its role words taken out: "Peak 1 Gain" and "Peak 1 Freq" share "peak 1".
      const rest = name.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/frequency|freq|gain|boost|level|atten|bandwidth|width|reso\w*|\bq\b|\bbw\b|type|shape|mode|bypass|enable\w*|active|hidden|\bon\b|\bhz\b|\bdb\b/g, ' ').replace(/\s+/g, ' ').trim();
      if (!rest || rest.length > 20 || rest === 'parameter') return null;
      key = `n:${rest}`;
    }
    if (!['freq', 'gain', 'q'].includes(role) && !num && !/^(hpf|lpf|lf|lmf|hmf|mf|hf|n:)/.test(key)) return null;
    if (key === 'n:eq') return null;   // "EQ On", "EQ": the whole EQ's switch (see eqDisabled), not a band
    const sign = role === 'gain' && /atten|\bcut\b/.test(text) && !/lo(w)? ?cut|hi(gh)? ?cut/.test(text) ? -1 : 1;
    return { key, role, sign };
  },

  /**
   * Read EQ bands from a plugin's parameters, automatically, by their names, ids and displays:
   * `eq_b2_freq`, `Band 2 Gain`, `lf_gain`, `hpf_freq`, `Peak 1 Freq`... Returns
   * `[{ type, freq, gain, q }]` with type `bell`, `lowshelf`, `highshelf`, `hpf` or `lpf`, only
   * for bands with a frequency that are not hidden or switched off. Each band also carries, not
   * enumerable, `refs: { freq, q, gains: [{ p, sign }] }`: the parameters to write. Plugins
   * whose parameters say nothing this can read give `[]`.
   */
  eqBands(allParams, pluginName = '', { includeOff = false } = {}) {
    const params = AddOnLogic.eqParamsInUse(allParams);
    const lib = AddOnLogic.libraryBands(params, pluginName);
    if (lib.length) return lib;
    const fixed = AddOnLogic.fixedBands(params, pluginName);
    if (fixed.length) return fixed;
    const bands = new Map();
    for (const p of params) {
      const r = AddOnLogic.eqRole(p);
      if (!r) continue;
      if (!bands.has(r.key)) bands.set(r.key, { refs: { gains: [] } });
      const b = bands.get(r.key);
      const disp = String(p.display?.value ?? '').toLowerCase();
      const on = p.real.value;
      if (r.role === 'freq') {
        const text = `${p.id} ${p.name?.value ?? ''}`.toLowerCase();
        if (!b.refs.freq || !/atten/.test(text)) { b.freq = AddOnLogic.paramNumber(p); b.refs.freq = p; }
      } else if (r.role === 'q') { b.q = AddOnLogic.paramNumber(p); b.refs.q = p; }
      else if (r.role === 'shape') { b.shape = disp || String(on ?? '').toLowerCase(); b.refs.shape = p; }
      else if (r.role === 'slope') b.slope = true;
      else if (r.role === 'shelf') b.shelfOn = /^on$/.test(disp.trim());
      else if (r.role === 'gain') { b.gain = (b.gain ?? 0) + (AddOnLogic.paramNumber(p) ?? 0) * r.sign; b.refs.gains.push({ p, sign: r.sign }); }
      if (['hidden', 'bypass', 'enable'].includes(r.role) && !b.refs.onoff) b.refs.onoff = { p, role: r.role };
      if (r.role === 'hidden') { if (/^(hidden|hide|yes|on|true)$/.test(disp) || (disp === '' && on === true)) b.off = true; }
      else if (r.role === 'bypass') { if (/^(on|yes|true|bypass(ed)?|active)$/.test(disp) || (disp === '' && on === true)) b.off = true; }
      else if (r.role === 'enable' && /^cut$/.test(disp.trim())) { b.sign = -1; b.refs.onoff = { p, role: r.role }; }    // Manley: CUT / OUT / BOOST
      else if (r.role === 'enable' && /^boost$/.test(disp.trim())) { b.sign = 1; b.refs.onoff = { p, role: r.role }; }
      else if (r.role === 'enable') { if (/^(off|no|false|disabled?|inactive|bypass(ed)?|out|none)$|not ?used|unused/.test(disp) || (disp === '' && on === false)) b.off = true; }
    }
    const out = [];
    const numbered = [...bands.keys()].filter((k) => /^b\d+$/.test(k)).sort((a, b) => +a.slice(1) - +b.slice(1));
    // A band with a gain but no frequency knob has a fixed frequency (Century's 110 Hz and 10 kHz
    // shelves): the usual one for its place, from the plugin's own panel when known.
    const FIXED_HZ = /century/i.test(pluginName) ? { lf: 110, hf: 10000 } : {};
    const DEFAULT_HZ = { lf: 100, lmf: 400, mf: 1000, hmf: 3000, hf: 10000 };
    for (const [key, b] of bands) {
      if (b.freq === undefined && b.refs.gains.length && DEFAULT_HZ[key]) {
        b.freq = FIXED_HZ[key] ?? DEFAULT_HZ[key];
        if (!b.shape && (key === 'lf' || key === 'hf')) b.shape = key === 'lf' ? 'low shelf' : 'high shelf';
      }
    }
    for (const [key, b] of bands) {
      // A high band shown without its unit ("16.0" on a Millennia's High) is in kHz.
      if (b.freq > 0 && b.freq < 25 && /^(hf|hmf)$/.test(key)) b.freq *= 1000;
      if (!(b.freq > 10 && b.freq < 30000)) continue;
      // Off bands: left out, or (asked for) returned marked `off`, to draw hollow and switch on.
      // Bands hidden in the plugin (Claro's spare 20) stay out either way.
      if (b.off && (!includeOff || b.refs.onoff?.role === 'hidden')) continue;
      const sh = b.shape ?? '';
      let type = 'bell';
      if (b.slope && !b.refs.gains.length) type = b.freq < 1000 ? 'hpf' : 'lpf';   // a band with a slope and no gain is a cut filter
      else if (b.shelfOn) type = b.freq < 1000 ? 'lowshelf' : 'highshelf';
      else
      if (key === 'hpf' || /high ?pass|\bhpf?\b|lo(w)? ?cut/.test(sh)) type = 'hpf';
      else if (key === 'lpf' || /low ?pass|\blpf?\b|hi(gh)? ?cut/.test(sh)) type = 'lpf';
      else if (/shelf/.test(sh)) type = /hi|high/.test(sh) ? 'highshelf' : /lo|low/.test(sh) ? 'lowshelf' : (b.freq < 1000 ? 'lowshelf' : 'highshelf');
      else if (/bell|peak|notch|band/.test(sh)) type = 'bell';
      else if (b.q === undefined && (key === 'lf' || key === numbered[0])) type = 'lowshelf';
      else if (b.q === undefined && (key === 'hf' || key === numbered.at(-1))) type = 'highshelf';
      if (b.sign === -1) for (const g of b.refs.gains) g.sign = -g.sign;
      const band = { type, freq: b.freq, gain: (b.gain ?? 0) * (b.sign === -1 ? -1 : 1), q: b.q > 0.05 && b.q < 40 ? b.q : 0.7 };
      Object.defineProperty(band, 'refs', { value: b.refs, enumerable: false });
      Object.defineProperty(band, 'off', { value: !!b.off, enumerable: false });
      out.push(band);
    }
    return out.sort((x, y) => x.freq - y.freq);
  },

  /**
   * EQs with fixed band frequencies and only a gain knob per band (graphic EQs such as the
   * Hitsville EQ): known plug-ins by name, or any whose band parameters name their frequency
   * ("50 Hz", "12.5k"). Same shape as {@link eqBands}.
   */
  /**
   * Built-in band maps for EQs whose parameter names need knowing, matched by plugin name: each
   * band names its parameters by pattern (`freq`, `gain`, `q`, or a fixed `hz`). Filled from
   * scans of real plugins; anything not here goes through the automatic reading below.
   */
  EQ_LIBRARY: [
    // { re: /plugin name/i, bands: [{ type: 'lowshelf', freq: /^low freq/i, gain: /^low gain/i }, ...] }
  ],
  libraryBands(params, pluginName = '') {
    const entry = AddOnLogic.EQ_LIBRARY.find((e) => e.re.test(pluginName));
    if (!entry) return [];
    const byName = (re) => re && params.find((p) => re.test(String(p.name?.value ?? '')));
    const out = [];
    for (const b of entry.bands) {
      const fp = byName(b.freq), gp = byName(b.gain), qp = byName(b.q);
      const freq = b.hz ?? (fp ? AddOnLogic.paramNumber(fp) : undefined);
      if (!(freq > 10 && freq < 30000)) continue;
      const q = qp ? AddOnLogic.paramNumber(qp) : b.qValue;
      const band = { type: b.type ?? 'bell', freq, gain: gp ? (AddOnLogic.paramNumber(gp) ?? 0) * (b.sign ?? 1) : 0, q: q > 0.05 && q < 40 ? q : 0.7 };
      Object.defineProperty(band, 'refs', { value: { freq: fp, q: qp, gains: gp ? [{ p: gp, sign: b.sign ?? 1 }] : [] }, enumerable: false });
      out.push(band);
    }
    return out.sort((a, b) => a.freq - b.freq);
  },

  FIXED_EQS: [
    { re: /hitsville/i, bands: [[/sub/, 50, 'lowshelf'], [/bass/, 130], [/lo(w)?\s*mid/, 320], [/^(?!.*(lo|low|hi|high)).*\bmid/, 800], [/hi(gh)?\s*mid/, 2000], [/treble/, 5000], [/^(?!.*mid).*\bhi(gh)?\b/, 12500, 'highshelf']] },
  ],
  /** The frequency a parameter's name gives ("50", "2k", "12.5 kHz"), or undefined. */
  nameFreq(p) {
    const n = String(p.name?.value ?? '').trim();
    const m = n.match(/^(\d+(?:[.,]\d+)?)\s*(k)?\s*(hz)?$/i);
    return m ? parseFloat(m[1].replace(',', '.')) * (m[2] ? 1000 : 1) : undefined;
  },
  fixedBands(params, pluginName = '') {
    const out = [];
    const prof = AddOnLogic.FIXED_EQS.find((x) => x.re.test(pluginName));
    const used = new Set();
    const push = (p, freq, type = 'bell') => {
      if (used.has(p)) return;
      used.add(p);
      const band = { type, freq, gain: AddOnLogic.paramNumber(p) ?? 0, q: 1 };
      Object.defineProperty(band, 'refs', { value: { gains: [{ p, sign: 1 }] }, enumerable: false });
      out.push(band);
    };
    const usable = params.filter((p) => !/bypass|power|\bin\b|out|output|input|link|phase|mode|type/i.test(`${p.name?.value ?? ''}`) && typeof p.real.value === 'number');
    if (prof) {
      for (const [re, freq, type] of prof.bands) {
        const p = usable.find((x) => !used.has(x) && (re.test(String(x.name?.value ?? x.id).toLowerCase()) || AddOnLogic.nameFreq(x) === freq));
        if (p) push(p, freq, type);
      }
    } else {
      // A band named by its frequency: "50 Hz", "1.6 kHz", "12.5k", "Band 1kHz".
      for (const p of usable) {
        const n = String(p.name?.value ?? '');
        // Also a bare number, as graphic EQs and the Hitsville label their knobs: "50", "2000", "12.5k".
        const m = n.match(/(\d+(?:[.,]\d+)?)\s*(k)?\s*hz\b|(\d+(?:[.,]\d+)?)\s*k\b/i) || n.match(/^\s*()()(\d+(?:[.,]\d+)?)\s*$/);
        if (!m || /freq|\bq\b|width/i.test(n)) continue;
        const bare = m[1] === '' && m[2] === '';
        const f = parseFloat((m[1] || m[3]).replace(',', '.')) * (bare ? 1 : (m[2] || m[3] ? 1000 : 1));
        if (f > 10 && f < 30000) push(p, f);
      }
      if (out.length < 3) return [];
    }
    return out.sort((a, b) => a.freq - b.freq);
  },

  /**
   * Bands from a map the user made for a plugin whose parameter names say nothing readable:
   * `[{ type, freq, gain, q }]` with parameter ids. Same shape as {@link eqBands}.
   */
  eqBandsFromMap(params, map) {
    const byId = new Map(params.map((p) => [p.id, p]));
    const out = [];
    for (const m of map ?? []) {
      const fp = byId.get(m.freq);
      const freq = fp ? AddOnLogic.paramNumber(fp) : undefined;
      if (!(freq > 10 && freq < 30000)) continue;
      const gp = m.gain ? byId.get(m.gain) : undefined, qp = m.q ? byId.get(m.q) : undefined;
      const q = qp ? AddOnLogic.paramNumber(qp) : undefined;
      const band = { type: m.type || 'bell', freq, gain: gp ? AddOnLogic.paramNumber(gp) ?? 0 : 0, q: q > 0.05 && q < 40 ? q : 0.7 };
      Object.defineProperty(band, 'refs', { value: { freq: fp, q: qp, gains: gp ? [{ p: gp, sign: 1 }] : [] }, enumerable: false });
      out.push(band);
    }
    return out;
  },

  // Writing a band: parameters in their own units, or by position for plug-ins that only take 0..1.
  _samples: new WeakMap(),

  /** Remember where a parameter's position (0..1) put its displayed number, to learn its scale. */
  learn(p) {
    const n = p.normalized?.value, d = AddOnLogic.displayNumber(p);
    if (typeof n !== 'number' || d === undefined || !Number.isFinite(d)) return;
    let list = AddOnLogic._samples.get(p);
    if (!list) AddOnLogic._samples.set(p, (list = []));
    const i = list.findIndex((x) => Math.abs(x[0] - n) < 1e-4);
    if (i >= 0) list[i] = [n, d]; else list.push([n, d]);
    list.sort((a, b) => a[0] - b[0]);
    if (list.length > 64) list.splice(1, 1);
  },

  /**
   * How to write `want` (in the parameter's units, as its display shows them) to `p`: `{ real }`
   * for a stepped parameter (nearest step) or one whose `real` is in those units, else
   * `{ normalized }` from the scale learned so far (log for frequency and Q). `kind` is `freq`,
   * `gain` or `q`. `undefined` when there is nothing numeric to write.
   */
  writeTarget(p, want, kind = 'gain') {
    const log = kind === 'freq' || kind === 'q';
    const T = (v) => (log ? Math.log(Math.max(v, 1e-3)) : v);
    const steps = p.realValues?.value ?? [], labels = p.displayValues?.value ?? [];
    if (p.discrete?.value && steps.length) {
      const nums = labels.length === steps.length ? labels.map((l) => AddOnLogic.displayNumber({ display: { value: l } })) : steps;
      let best = -1, bd = Infinity;
      nums.forEach((v, i) => { if (typeof v !== 'number') return; const d = Math.abs(T(v) - T(want)); if (d < bd) { bd = d; best = i; } });
      return best >= 0 ? { real: steps[best] } : undefined;
    }
    const r = p.real.value, d = AddOnLogic.displayNumber(p);
    if (typeof r === 'number' && (d === undefined || Math.abs(r - d) <= Math.max(0.02 * Math.abs(d), 0.06))) return { real: want };
    if (typeof p.normalized?.value !== 'number') return undefined;
    AddOnLogic.learn(p);
    const pts = (AddOnLogic._samples.get(p) ?? []).filter((x) => !log || x[1] > 0);
    const y = T(want);
    let n;
    if (pts.length >= 2) {
      // Interpolate between the two learned points around the target (or the nearest two).
      let i = pts.findIndex((x, k) => k > 0 && (T(pts[k - 1][1]) - y) * (T(x[1]) - y) <= 0);
      if (i < 0) i = Math.abs(T(pts[0][1]) - y) < Math.abs(T(pts.at(-1)[1]) - y) ? 1 : pts.length - 1;
      const [n0, d0] = pts[i - 1], [n1, d1] = pts[i];
      n = T(d1) === T(d0) ? n1 : n0 + ((y - T(d0)) * (n1 - n0)) / (T(d1) - T(d0));
    } else if (pts.length === 1) {
      const span = kind === 'freq' ? Math.log(1000) : kind === 'q' ? Math.log(100) : 36;   // 20 Hz..20 kHz, Q 0.1..10, ±18 dB
      n = pts[0][0] + (y - T(pts[0][1])) / span;
    } else return undefined;
    return { normalized: Math.max(0, Math.min(1, n)) };
  },

  /** Write `want` to `p` as {@link writeTarget} says; resolves when sent. */
  async writeNumber(p, want, kind) {
    const t = AddOnLogic.writeTarget(p, want, kind);
    if (!t) return;
    if ('real' in t) { if (t.real !== p.real.value) await p.real.set(t.real); }
    else if (Math.abs(t.normalized - p.normalized.value) > 1e-5) await p.normalized.set(t.normalized);
  },

  /** Kept for callers that want the nearest step only. */
  targetValue(p, want, { log = false } = {}) {
    const t = AddOnLogic.writeTarget(p, want, log ? 'freq' : 'gain');
    return t && 'real' in t ? t.real : undefined;
  },

  /** The parameters eqBands reads (frequency, gain, Q, shape and band on/off), to follow for redraws. */
  eqParams(params) {
    return params.filter((p) => AddOnLogic.eqRole(p));
  },

  // ---- What a plugin is, and its useful knobs ---------------------------------------------------

  /**
   * What kind of processor a plugin is, from LUNA's categories and its name: `eq`, `comp`,
   * `reverb`, `delay`, `sat`, `mod` or `other`.
   */
  pluginKind(categories = [], name = '') {
    const c = `${(categories ?? []).join(' ')} ${name}`.toLowerCase();
    // LUNA's categories first: an EQ is an EQ even when it also lists dynamics among them.
    const cats = (categories ?? []).join(' ').toLowerCase();
    if (/equali/.test(cats) && !/compress|limit/.test(cats)) return 'eq';
    if (/compress|limit/.test(cats)) return 'comp';
    if (/reverb/.test(cats)) return 'reverb';
    if (/delay|echo/.test(cats)) return 'delay';
    if (/compress|limit|dynamic|leveling|1176|la-?2a|fairchild|\bbus comp|2500|33609|distressor|gate|expander|de-?ess/.test(c)) return 'comp';
    if (/equali|\beq\b|filter|pultec|hitsville|neve 10|api 5[56]0|channel strip/.test(c)) return 'eq';
    if (/reverb|\bverb|plate|hall|room|lexicon|ems?t|capitol chambers|pure plate/.test(c)) return 'reverb';
    if (/delay|echo|ep-34|galaxy|space echo|tape echo/.test(c)) return 'delay';
    if (/satur|distort|tape|drive|amp|preamp|exciter|decapitator|harmonic/.test(c)) return 'sat';
    if (/chorus|flang|phas|modul|tremolo|vibrato|rotary|leslie/.test(c)) return 'mod';
    return 'other';
  },

  /** Name patterns for the parameters worth a knob, in the order they show, per kind. */
  KNOB_ROLES: {
    comp: [/thresh|peak ?red|pk ?red|^input$|input gain|compress(ion)?$|^gain$/, /ratio/, /attack|\batk\b|time ?const/, /release|\brel\b|recovery/, /make.?up|output|^gain$|out gain/, /\bmix\b|blend|wet|dry ?\/? ?wet|parallel/, /headroom/],
    reverb: [/decay|reverb time|\btime\b|size|length/, /pre.?delay/, /\bmix\b|wet|blend|dry ?\/? ?wet/, /damp|hi.?cut|high cut|hf|tone/, /width|spread/, /lo.?cut|low cut/],
    delay: [/\btime\b|delay|note|rate/, /feedback|repeats?|regen/, /\bmix\b|wet|blend|dry ?\/? ?wet/, /hi.?cut|high cut|tone|filter/, /mod|wow|flutter/],
    sat: [/drive|input|satur|amount|heat|bias/, /tone|color|colour|character/, /output|^gain$|trim/, /\bmix\b|blend|wet/],
    mod: [/rate|speed/, /depth|intensity|amount/, /feedback|regen/, /\bmix\b|wet|blend/],
    eq: [/output|^gain$|trim/],
    other: [/\bmix\b|wet|blend/, /output|^gain$/],
  },

  /**
   * Up to `max` parameters worth a knob, chosen without the user: by kind (threshold, ratio,
   * attack, release, makeup, mix for a compressor; decay, pre-delay, mix for a reverb...), then,
   * for anything else, the first continuous parameters that are not switches or housekeeping.
   * An EQ whose bands read as a curve gets none (the curve is its control).
   */
  defaultKnobs(params, { categories = [], name = '', eqReadable = false, max = 7 } = {}) {
    const kind = AddOnLogic.pluginKind(categories, name);
    if (kind === 'eq' && eqReadable) return [];
    params = AddOnLogic.liveParams(params);
    const junk = /bypass|power|\bon\b|\bin\b|^in\/?out|enable|hidden|solo|listen|link|meter|vu|display|preset|oversampl|quality|mode|channel|stereo|sidechain|sc |phase|polarity|midi|bank|page|zoom|ui|scale|lock|learn/i;
    // Continuous parameters, and stepped ones with more than two steps (a ratio switch, a stepped
    // frequency); never on/off switches.
    const usable = params.filter((p) => (!p.discrete?.value || (p.numSteps?.value ?? (p.realValues?.value ?? []).length) > 2) && typeof p.real.value !== 'boolean' && p.real.value != null && !junk.test(String(p.name?.value ?? '')));
    const out = [];
    if (kind === 'eq') {
      // An EQ with no curve to draw: its gains first, then its frequencies, as the knobs to reach.
      const disp = (p) => String(p.display?.value ?? '');
      for (const p of usable.filter((x) => /db/i.test(disp(x)) && !/out|trim/i.test(String(x.name?.value ?? '')))) { if (out.length < max) out.push(p); }
      for (const p of usable.filter((x) => /hz/i.test(disp(x)))) { if (out.length < max) out.push(p); }
      return out.map((p) => p.id);
    }
    for (const re of AddOnLogic.KNOB_ROLES[kind] ?? []) {
      const p = usable.find((x) => !out.includes(x) && re.test(AddOnLogic.bareName(x)));
      if (p) out.push(p);
      if (out.length >= max) break;
    }
    if (out.length < Math.min(3, max) && kind !== 'eq') for (const p of usable) { if (out.length >= max) break; if (!out.includes(p)) out.push(p); }
    return out.map((p) => p.id);
  },

  /**
   * A compressor's static curve from its parameters: `{ threshold, ratio, knee, makeup, refs }`
   * in dB (ratio as n:1, `Infinity` for a limiter), or `null` when it has no threshold and ratio
   * to read (an 1176 or LA-2A, driven by input and output, has no curve to draw).
   */
  compressor(params) {
    params = AddOnLogic.liveParams(params);
    const find = (re) => params.find((p) => re.test(AddOnLogic.bareName(p)) && typeof p.real.value === 'number');
    const th = find(/thresh/), ra = find(/ratio/);
    if (!th || !ra) return null;
    const threshold = AddOnLogic.paramNumber(th);
    const rd = String(ra.display?.value ?? '').toLowerCase();
    let ratio = /inf|∞|limit/.test(rd) ? Infinity : AddOnLogic.paramNumber(ra);
    if (!(threshold <= 24 && threshold >= -80) || !(ratio >= 1)) return null;
    const kn = find(/knee/), mk = find(/make.?up|output gain|^output$|^gain$/);
    let knee = kn ? AddOnLogic.paramNumber(kn) : 0;
    const kd = String(kn?.display?.value ?? '').toLowerCase();
    if (/soft/.test(kd)) knee = 12; else if (/med/.test(kd)) knee = 6; else if (/hard/.test(kd)) knee = 0;
    if (!(knee >= 0 && knee <= 40)) knee = 0;
    const makeup = mk ? AddOnLogic.paramNumber(mk) ?? 0 : 0;
    return { threshold, ratio, knee, makeup: Math.abs(makeup) <= 40 ? makeup : 0, refs: { threshold: th, ratio: ra } };
  },

  /**
   * How to estimate a compressor's gain reduction from the channel's level, for any compressor:
   * `{ kind: 'curve', ...compressor() }` when it has a threshold and ratio, or `{ kind: 'input',
   * threshold, ratio, input, output }` for one driven by its input (1176, LA-2A, 175-B...): a
   * fixed internal threshold of -18 dBFS (0 VU) that the input knob pushes the signal into.
   * `null` when it is not a compressor. Orientative: no plugin reports its gain reduction.
   */
  compModel(params, { categories = [], name = '' } = {}) {
    const curve = AddOnLogic.compressor(params);
    if (curve) return { kind: 'curve', ...curve };
    if (AddOnLogic.pluginKind(categories, name) !== 'comp') return null;
    params = AddOnLogic.liveParams(params);
    const find = (re) => params.find((p) => re.test(AddOnLogic.bareName(p)) && typeof p.real.value === 'number');
    const inp = find(/^input$|input gain|peak ?red|pk ?red|compress(ion)?$/) ?? find(/^gain$/), out = find(/^output|output gain|make.?up|^level$/), ra = find(/ratio/);
    if (!inp) return null;
    let input = AddOnLogic.paramNumber(inp) ?? 0;
    // LA-2A style peak reduction 0..100: more reduction is like more input.
    if (/peak ?red|pk ?red|compress|^gain$/.test(AddOnLogic.bareName(inp))) input = (input / (input <= 10 ? 10 : 100)) * 30 - 10;
    if (!(Math.abs(input) <= 60)) input = 0;
    let ratio = ra ? AddOnLogic.paramNumber(ra) : undefined;
    if (!(ratio >= 1)) ratio = /1176|fet/i.test(name) ? 4 : 3;
    const output = out ? AddOnLogic.paramNumber(out) ?? 0 : 0;
    return { kind: 'input', threshold: -18, ratio, knee: 6, input, output: Math.abs(output) <= 60 ? output : 0 };
  },

  /**
   * Estimated gain reduction in dB (≥ 0) for a compressor, using the channel's level (`postDb`,
   * fader taken out) as the level going into it, as LUNA gives no level before the plugin:
   * how far the curve pulls that level down. Undoing the output stage first for a compressor
   * driven by its input. Orientative only, and kept modest on purpose: a forward estimate, not
   * an inversion (which blows up with the ratio).
   */
  estimateGR(postDb, model) {
    if (!model || !Number.isFinite(postDb)) return 0;
    const x = model.kind === 'curve' ? postDb - (model.makeup ?? 0) : postDb - model.output;
    const gr = x - AddOnLogic.compOut(x, { threshold: model.threshold, ratio: model.ratio, knee: model.knee ?? 0, makeup: 0 });
    return Math.max(0, gr);
  },

  /** Output level in dB for an input level, through a soft-knee compressor (Giannoulis et al.). */
  compOut(x, { threshold, ratio, knee, makeup = 0 }) {
    const slope = ratio === Infinity ? 1 : 1 - 1 / ratio;
    const d = x - threshold;
    let y;
    if (knee > 0 && Math.abs(d) <= knee / 2) y = x - (slope * (d + knee / 2) ** 2) / (2 * knee);
    else if (d > knee / 2) y = x - slope * d;
    else y = x;
    return y + makeup;
  },

  // ---- Families by name: drums, bass, guitars... for colours and fader groups -----------------

  FAMILIES: [
    ['bv', /\b(bv|bvs|bgv|bgvs|backing|backs?|coros?|choir|harm(ony|onies)?|dbl|double|dobles?|ad.?libs?)\b/i],
    ['lead', /\b(lead|ld|lv|main ?vox|vox|vocals?|voz|veu|voix|voce|voice|singer|cantante|rap)\b/i],
    ['drums', /\b(kick|kik|bd|snare|snr|sn|sd|toms?|hh|hats?|hi.?hats?|oh|ohs|overheads?|rooms?|drums?|kit|perc|percussion|percusi[oó]n|cymbals?|ride|crash|clap|claps|bombo|caja|platos|bater[ií]a|shaker|tamb(ourine)?|conga|bongo|caj[oó]n|loop)\b/i],
    ['bass', /\b(bass|bajo|baix|basse|basso|sub|808|contrabajo|upright)\b/i],
    ['gtr', /\b(gtrs?|guitars?|guitarra|guitare|chitarra|gitarre|acoustic|ac ?gtr|electric)\b/i],
    ['keys', /\b(keys|piano|rhodes|wurli|organ|[oó]rgano|synths?|pad|pads|pluck|arp|strings|cuerdas|brass|horns?|sax)\b/i],
    ['fx', /\b(verb|reverb|rev|plate|hall|delay|dly|echo|fx)\b/i],
  ],
  FAMILY_NAMES: { drums: 'Drums', bass: 'Bass', gtr: 'Guitars', keys: 'Keys', lead: 'Vocals', bv: 'Backing vocals', fx: 'FX' },
  // ARGB from PALETTE: red, orange, green, teal, blue, purple, pink.
  FAMILY_COLORS: { drums: 0xffe8473f, bass: 0xfff0763b, gtr: 0xff6cc94f, keys: 0xff35c2c0, lead: 0xff3aa7e8, bv: 0xff7a68ee, fx: 0xffd45dc8 },

  /** A channel's family from its name, or null. */
  familyOf(name, isBus = false) {
    const w = String(name ?? '').replace(/[_\-.]+/g, ' ').replace(/([a-z])(\d)/gi, '$1 $2');
    if (isBus && /\b(verb|reverb|rev|plate|hall|delay|dly|echo|fx)\b/i.test(w)) return 'fx';
    const instrument = /\b(gtrs?|guitars?|guitarra|synths?|keys|piano|organ|strings|brass|sax|horns?|pad)\b/i.test(w);
    for (const [k, re] of AddOnLogic.FAMILIES) {
      if (k === 'fx' && !isBus) continue;
      if (instrument && (k === 'lead' || k === 'bv')) continue;
      if (re.test(w)) return k;
    }
    return null;
  },

  /**
   * Fader groups and colours for a session's channels by their names: `{ families: [{ key, ids }],
   * groups: { channelId: 1..8 } }`, only for families with two or more channels (a group of one
   * does nothing), up to eight.
   */
  familyPlan(channels) {
    const by = new Map();
    for (const ch of channels) {
      const k = AddOnLogic.familyOf(ch.name?.value, AddOnLogic.kindOf(ch) === 'bus');
      if (!k) continue;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(ch.id);
    }
    const order = ['drums', 'bass', 'gtr', 'keys', 'lead', 'bv', 'fx'];
    const families = order.filter((k) => (by.get(k) ?? []).length >= 2).slice(0, 8).map((key) => ({ key, ids: by.get(key) }));
    const groups = {};
    families.forEach((f, i) => { for (const id of f.ids) groups[id] = i + 1; });
    return { families, groups };
  },

  /** Magnitude in dB of one band at frequency f (RBJ cookbook biquads at 48 kHz). */
  bandDb(b, f, fs = 48000) {
    const A = 10 ** (b.gain / 40);
    const w0 = (2 * Math.PI * Math.min(b.freq, fs / 2.1)) / fs;
    const cos = Math.cos(w0), sin = Math.sin(w0);
    const alpha = sin / (2 * b.q);
    let b0, b1, b2, a0, a1, a2;
    if (b.type === 'bell') { b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A; }
    else if (b.type === 'lowshelf' || b.type === 'highshelf') {
      const s = 2 * Math.sqrt(A) * (sin / (2 * 0.707));
      const sg = b.type === 'lowshelf' ? 1 : -1;
      b0 = A * ((A + 1) - sg * (A - 1) * cos + s); b1 = sg * 2 * A * ((A - 1) - sg * (A + 1) * cos); b2 = A * ((A + 1) - sg * (A - 1) * cos - s);
      a0 = (A + 1) + sg * (A - 1) * cos + s; a1 = -sg * 2 * ((A - 1) + sg * (A + 1) * cos); a2 = (A + 1) + sg * (A - 1) * cos - s;
    } else if (b.type === 'hpf') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    else { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    const w = (2 * Math.PI * f) / fs;
    const re = (c0, c1, c2) => c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w);
    const im = (c1, c2) => -(c1 * Math.sin(w) + c2 * Math.sin(2 * w));
    const num = Math.hypot(re(b0, b1, b2), im(b1, b2));
    const den = Math.hypot(re(a0, a1, a2), im(a1, a2));
    return 20 * Math.log10(num / den);
  },

  /** The summed response in dB of every band at each frequency in `freqs`. */
  eqResponse(bands, freqs) {
    return freqs.map((f) => bands.reduce((sum, b) => sum + AddOnLogic.bandDb(b, f), 0));
  },

  /** Position (0..1, left to right) of a frequency on the EQ view's 20 Hz–20 kHz log axis. */
  eqX(f) { return Math.log10(Math.max(20, Math.min(20000, f)) / 20) / 3; },
  /** Position (0..1, top to bottom) of a gain on a ±`range` dB view. */
  eqY(db, range) { return 0.5 - (Math.max(-range, Math.min(range, db)) / range) * 0.46; },

  /** `n` frequencies spaced evenly on a log scale from 20 Hz to 20 kHz. */
  logFreqs(n) {
    return Array.from({ length: n }, (_, i) => 20 * 1000 ** (i / (n - 1)));
  },

  // ---- The selected channel opens wide ----------------------------------------------------

  /**
   * The id of the channel to show wide, among `shown`: LUNA's focused track when it is
   * selected, else the first selected one shown. `collapsedId` is a channel the user closed
   * here; it stays narrow until the selection moves. Null when nothing qualifies.
   */
  expandedId(session, shown, collapsedId = null) {
    const ids = new Set(shown.map((ch) => ch.id));
    const sel = (session.context.selectionTracks.value ?? []).filter((id) => ids.has(id));
    if (sel.length === 0) return null;
    const focus = session.context.lastSelectedTrack.value;
    const id = focus && sel.includes(focus) ? focus : sel[0];
    return id === collapsedId ? null : id;
  },

  /**
   * The insert slots that hold a plugin, in slot order, with a display name. The slot's own
   * plugin_name can stay null for a loaded plugin (fact 86), so `nameOf(pluginId)` (the
   * catalog) is asked first.
   */
  inserts(ch, nameOf = () => undefined) {
    // The console slot (LUNA Channel, API Vision…), the summing input and tape come first, as
    // LUNA's mixer shows them apart from the effect inserts; then effect_0, effect_1…
    const rank = (id) => (id === 'console' ? 0 : id === 'bus_input' ? 1 : id === 'tape' ? 2 : 10 + Number(id.split('_')[1] ?? 0));
    return ch.effects.items
      .filter((slot) => !slot.isEmpty && AddOnLogic.SHOWN_SLOT_RE.test(slot.id))
      .sort((a, b) => rank(a.id) - rank(b.id))
      .map((slot) => ({
        slot,
        name: AddOnLogic.slotName(slot, nameOf),
        error: slot.pluginError.value ?? slot.pluginLicenseError?.value ?? null,
        place: /^effect_/.test(slot.id) ? null : slot.id === 'bus_input' ? 'summing' : slot.id,
      }))
      // LUNA Channel, API Vision… in the console slot can show up again as an insert: keep the console one.
      .filter((row, _, rows) => row.place || !rows.some((r) => r.place === 'console' && AddOnLogic.sameName(r.name, row.name)));
  },

  /** A slot's plugin name: the catalog's, else the slot's own, else its id. */
  slotName(slot, nameOf = () => undefined) {
    return nameOf(slot.pluginId.value) ?? slot.pluginName.value ?? slot.pluginId.value ?? '…';
  },

  /** Two plugin names that mean the same plugin (case and spacing aside). */
  sameName(a, b) {
    const n = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    return n(a) !== '' && n(a) === n(b);
  },

  /**
   * One slot per plugin name, for the EQ view: where the console slot and an insert hold the same
   * plugin, keep the one whose bands can be read (the console one when both can).
   */
  dedupeSlots(slots, nameOf = () => undefined) {
    const out = [];
    const rank = (sl) => (AddOnLogic.eqBands(sl.params, sl.pluginName?.value ?? '').length > 0 ? 0 : 2) + (sl.id === 'console' ? 0 : 1);
    for (const sl of [...slots].sort((a, b) => rank(a) - rank(b))) {
      if (!out.some((o) => AddOnLogic.sameName(AddOnLogic.slotName(o, nameOf), AddOnLogic.slotName(sl, nameOf)))) out.push(sl);
    }
    return slots.filter((sl) => out.includes(sl));
  },

  /** Insert slots the wide strip lists: effect inserts, the console slot and the summing input. */
  SHOWN_SLOT_RE: /^(effect_\d+|console|bus_input)$/,   // not tape: LUNA opens only a generic parameter page for it

  /** The sends that go somewhere, in slot order, with the destination's name. */
  sends(ch) {
    return ch.outputs.items
      .filter((o) => o.isSend && (o.destinations.value ?? []).length > 0)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((send) => ({
        send,
        to: (send.destinations.value ?? []).map((d) => (d.error ? `${d.name} (!)` : d.name)).join(' + '),
      }));
  },

  /**
   * A string that changes when what the wide strip lists changes (plugins loaded or removed,
   * sends routed or cleared), so the page rebuilds it only then.
   */
  wideKey(ch) {
    const slots = ch.effects.items.map((s) => `${s.id}=${s.pluginId.value ?? ''}:${s.pluginError.value ?? ''}`).join(',');
    const sends = ch.outputs.items.filter((o) => o.isSend).map((o) => `${o.id}>${(o.destinations.value ?? []).map((d) => d.uid).join('+')}`).join(',');
    return `${slots}|${sends}`;
  },

  /** Select a track in LUNA, as clicking its name in LUNA's own mixer does. */
  async select(session, ch) {
    await session.context.selectionTracks.set([ch.id]);
    await session.context.lastSelectedTrack.set(ch.id);
  },

  // ---- Folders: nesting and collapsing --------------------------------------------------------

  /** The folders `ch` is inside, outermost first ([] at the session root). */
  ancestors(session, ch) {
    const out = [];
    let id = ch.folderUid.value ?? null;
    for (let guard = 0; id && guard < 32; guard++) {
      const f = session.buses.byId(id);
      if (!f) break;
      out.unshift(f);
      id = f.folderUid.value ?? null;
    }
    return out;
  },

  /** How many channels are inside `folder`, at any depth. */
  folderSize(session, folder) {
    return AddOnLogic.channels(session).filter((ch) => AddOnLogic.ancestors(session, ch).includes(folder)).length;
  },

  /**
   * The channels the mixer shows: those that pass the filter, less those inside a folder
   * collapsed here. While searching by name, matches show even inside a collapsed folder.
   */
  shown(session, filter, collapsed = new Set()) {
    const list = AddOnLogic.filtered(session, filter);
    if (collapsed.size === 0 || filter.query.trim()) return list;
    return list.filter((ch) => !AddOnLogic.ancestors(session, ch).some((f) => collapsed.has(f.id)));
  },

  // ---- Channel colours -----------------------------------------------------------------------

  /** The colours offered for a channel: 24, in rows of hues from warm to cool, plus greys. */
  PALETTE: [
    0xffe8473f, 0xfff0763b, 0xfff2a33a, 0xffeccd3c, 0xffb7d43f, 0xff6cc94f,
    0xff3fbf86, 0xff35c2c0, 0xff3aa7e8, 0xff4f7ff0, 0xff7a68ee, 0xffa65fe6,
    0xffd45dc8, 0xffe85d92, 0xffb5463f, 0xffb87a3f, 0xff9a8f4a, 0xff5f8f5a,
    0xff4c8a8c, 0xff4f6f9e, 0xff76689c, 0xff9a9aa3, 0xff6b6b73, 0xffd8d8de,
  ],

  /**
   * Colour a channel, or every selected channel when it is one of several selected (as LUNA's
   * own colour menu does), as one undo step. Resolves to how many were coloured.
   */
  async setColor(session, ch, argb) {
    const sel = session.context.selectionTracks.value ?? [];
    const targets = sel.length > 1 && sel.includes(ch.id)
      ? AddOnLogic.channels(session).filter((c) => sel.includes(c.id) && !['master', 'other'].includes(AddOnLogic.kindOf(c)))
      : [ch];
    const todo = targets.filter((c) => (c.color.value >>> 0) !== (argb >>> 0));
    if (todo.length === 1) await todo[0].color.set(argb);
    else if (todo.length) await session.transaction('Compact Mixer: colour', async () => { await Promise.all(todo.map((c) => c.color.set(argb))); });
    return targets.length;
  },

  // ---- Fader groups --------------------------------------------------------------------------

  /** Eight groups, each with its colour. */
  GROUP_COLORS: ['#e8594f', '#f29a3a', '#e9cf3c', '#5cc861', '#3fc7c0', '#4f8ff0', '#9a6cf0', '#e46fc0'],

  /** The other channels in `ch`'s group (`groups`: uid -> 1..8), or [] when it has none. */
  groupMates(session, groups, ch) {
    const g = groups[ch.id];
    if (!g) return [];
    return AddOnLogic.channels(session).filter((c) => c !== ch && groups[c.id] === g);
  },

  /**
   * Mute or solo a channel and, when it is in a group, every channel of the group, to the
   * channel's new state, as one undo step. `which` is 'mute' or 'solo'.
   */
  async toggleGrouped(session, groups, ch, which, grouped = true) {
    const ctlOf = which === 'mute' ? AddOnLogic.muteOf : AddOnLogic.soloOf;
    const ctl = ctlOf(ch);
    if (!ctl) return;
    const to = !ctl.on;
    const all = [ch, ...(grouped ? AddOnLogic.groupMates(session, groups, ch) : [])].map(ctlOf).filter((c) => c && c.on !== to);
    if (all.length === 1) { await all[0].real.set(to); return; }
    await session.transaction(`Compact Mixer: ${which} group`, async () => { await Promise.all(all.map((c) => c.real.set(to))); });
  },

  /** Put a channel's fader, and its group's when `grouped`, back to LUNA's default (0 dB), as one undo step. */
  async resetGrouped(session, groups, ch, grouped = true) {
    const all = [ch, ...(grouped ? AddOnLogic.groupMates(session, groups, ch) : [])];
    if (all.length === 1) { await ch.gain.resetToDefault(); return; }
    await session.transaction('Compact Mixer: reset group faders', async () => { await Promise.all(all.map((c) => c.gain.resetToDefault())); });
  },

  /** How many channels each group holds: { 1: 3, 4: 2 }. Channels gone from the session are not counted. */
  groupCounts(session, groups) {
    const out = {};
    for (const ch of AddOnLogic.channels(session)) { const g = groups[ch.id]; if (g) out[g] = (out[g] ?? 0) + 1; }
    return out;
  },

  // ---- Linked faders -------------------------------------------------------------------------

  /**
   * Where a linked fader goes when the lead moves from `leadFrom` to `leadTo` (normalized, on
   * the lead's taper): the same change in dB, from where it started (`from`, on its own taper).
   * A fader at -inf stays there; one pushed below the bottom stops at -inf.
   */
  linkedValue(leadTaper, leadFrom, leadTo, taper, from) {
    if (from <= 0) return 0;
    const delta = leadTaper.toDb(leadTo) - leadTaper.toDb(leadFrom);
    if (!Number.isFinite(delta)) return leadTo <= 0 ? 0 : from;
    return Math.min(1, Math.max(0, taper.toNormalized(taper.toDb(from) + delta)));
  },

  // ---- Mix snapshots ---------------------------------------------------------------------------

  /** Load what a snapshot reads for every channel: strip, controls, and routed sends' controls. */
  async loadForSnapshot(session) {
    const all = AddOnLogic.channels(session).filter((ch) => AddOnLogic.kindOf(ch) !== 'other');
    await Promise.all(all.map(async (ch) => {
      await Promise.all([ch.loadStrip(), ch.controls.load(), ch.outputs.load()]).catch(() => undefined);
      await Promise.all(ch.outputs.items.filter((o) => o.isSend && (o.destinations.value ?? []).length).map((o) => o.controls.load().catch(() => undefined)));
    }));
    return all;
  },

  /**
   * The mix as it is now: per channel, fader, mute, solo, pans and each routed send's level and
   * mute. Plain data, by channel uid, to keep in storage.
   */
  captureMix(session) {
    const mix = {};
    for (const ch of AddOnLogic.channels(session)) {
      if (AddOnLogic.kindOf(ch) === 'other') continue;
      const row = { g: ch.gain.normalized.value ?? null };
      const m = AddOnLogic.muteOf(ch); if (m) row.m = m.on;
      const so = AddOnLogic.soloOf(ch); if (so) row.s = so.on;
      const pans = (ch.main.pans ?? []).map((c) => c.normalized.value ?? null);
      if (pans.length) row.p = pans;
      const sends = {};
      for (const o of ch.outputs.items.filter((x) => x.isSend && (x.destinations.value ?? []).length && x.controls.byId('gain'))) {
        sends[o.id] = { g: o.gain.normalized.value ?? null, m: o.mute.on };
      }
      if (Object.keys(sends).length) row.x = sends;
      mix[ch.id] = row;
    }
    return mix;
  },

  /** How many values `mix` would change now (0 when the mix is as the snapshot has it). */
  mixDiff(session, mix) {
    return AddOnLogic.mixChanges(session, mix).length;
  },

  /** Every write recalling `mix` needs: [control-ish view, value]. Channels gone since are skipped. */
  mixChanges(session, mix) {
    const out = [];
    const close = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-4;
    const num = (view, v) => { if (typeof v === 'number' && !close(view.value, v)) out.push([view, v]); };
    const bool = (ctl, v) => { if (ctl && typeof v === 'boolean' && ctl.on !== v) out.push([ctl.real, v]); };
    const byId = new Map(AddOnLogic.channels(session).map((ch) => [ch.id, ch]));
    for (const [id, row] of Object.entries(mix)) {
      const ch = byId.get(id);
      if (!ch) continue;
      num(ch.gain.normalized, row.g);
      bool(AddOnLogic.muteOf(ch), row.m);
      bool(AddOnLogic.soloOf(ch), row.s);
      (ch.main.pans ?? []).forEach((c, i) => num(c.normalized, row.p?.[i]));
      for (const [sid, sr] of Object.entries(row.x ?? {})) {
        const o = ch.outputs.byId(sid);
        if (!o?.controls.byId('gain')) continue;
        num(o.gain.normalized, sr.g);
        bool(o.mute, sr.m);
      }
    }
    return out;
  },

  /** Put the mix back as `mix` has it, as one undo step. Resolves to how many values changed. */
  async recallMix(session, mix, name = 'snapshot') {
    const changes = AddOnLogic.mixChanges(session, mix);
    if (!changes.length) return 0;
    await session.transaction(`Compact Mixer: recall ${name}`, async () => {
      await Promise.all(changes.map(([view, v]) => view.set(v)));
    });
    return changes.length;
  },

  /** Everything needed to load a plugin again elsewhere: id, parameter values, and IN/OUT. */
  async capturePlugin(slot) {
    await slot.controls.load().catch(() => undefined);
    const params = {};
    for (const c of slot.params) if (typeof c.normalized.value === 'number') params[c.id] = c.normalized.value;
    return { pluginId: slot.pluginId.value, params, on: slot.in.value !== false };
  },

  /** Load a captured plugin into `slot` with its parameter values and IN/OUT. */
  async restorePlugin(session, slot, cap) {
    if (slot.pluginId.value !== cap.pluginId || !slot.loaded.value) await slot.setPlugin(cap.pluginId);
    await slot.controls.load().catch(() => undefined);
    const end = Date.now() + 3000;
    while (Object.keys(cap.params).some((id) => !slot.controls.byId(id) || slot.controls.byId(id).initialized.value !== true) && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 100));
      await slot.controls.reload().catch(() => undefined);
    }
    const writes = Object.entries(cap.params)
      .map(([id, v]) => [slot.controls.byId(id), v])
      .filter(([c, v]) => c && c.initialized.value === true && Math.abs((c.normalized.value ?? -1) - v) > 1e-6);
    if (writes.length) await session.transaction('Compact Mixer: plugin settings', async () => { await Promise.all(writes.map(([c, v]) => c.normalized.set(v))); });
    if ((slot.in.value !== false) !== cap.on) await slot.setIn(cap.on);
  },

  /**
   * Move the effect insert at position `from` to position `to` in the channel's chain (positions
   * count only inserts in use, top to bottom). LUNA has no move for inserts, so each slot whose
   * plugin changes is loaded again with the plugin that goes there, its parameter values and its
   * IN/OUT. Resolves to how many slots were loaded.
   */
  async movePlugin(session, ch, from, to) {
    await ch.effects.load();
    const used = ch.effectSlots.filter((sl) => !sl.isEmpty);
    if (from === to || from < 0 || to < 0 || from >= used.length || to >= used.length) return 0;
    for (const sl of used) if (sl.editorOpen.value === true) await sl.closeEditor({ timeoutMs: 3000 }).catch(() => undefined);
    const caps = [];
    for (const sl of used) caps.push(await AddOnLogic.capturePlugin(sl));
    const order = caps.slice();
    order.splice(to, 0, order.splice(from, 1)[0]);
    let loaded = 0;
    for (let i = 0; i < used.length; i++) {
      if (order[i] === caps[i]) continue;
      await AddOnLogic.restorePlugin(session, used[i], order[i]);
      loaded++;
    }
    return loaded;
  },

  /**
   * Take the plugin out of a slot without hanging: close its window first (LUNA can stall
   * removing a plugin whose editor is open), then clear, and wait (up to `ms`) to see it gone.
   */
  async removePlugin(slot, ms = 8000) {
    if (slot.editorOpen.value === true) await slot.closeEditor({ timeoutMs: 3000 }).catch(() => undefined);
    await Promise.race([slot.clear(), new Promise((_, no) => setTimeout(() => no(new Error('LUNA did not answer the removal')), ms))]);
    const end = Date.now() + ms;
    while (!slot.isEmpty && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    if (!slot.isEmpty) throw new Error('The plugin is still there: LUNA did not remove it');
  },

  /**
   * The selection after clicking `ch` with modifiers, as in LUNA: plain click selects it alone,
   * Cmd/Ctrl adds or removes it, Shift selects the run from the last selected to it among `shown`.
   */
  clickSelection(current, last, ch, shown, { toggle = false, range = false } = {}) {
    if (toggle) return current.includes(ch.id) ? current.filter((id) => id !== ch.id) : [...current, ch.id];
    if (range && last) {
      const ids = shown.map((c) => c.id);
      const a = ids.indexOf(last), b = ids.indexOf(ch.id);
      if (a >= 0 && b >= 0) {
        const run = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
        return [...new Set([...current, ...run])];
      }
    }
    return [ch.id];
  },

  /** True when version `a` ("1.4.0" or "v1.4.0") is newer than `b`. */
  newer(a, b) {
    const n = (v) => String(v ?? '').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
    const x = n(a), y = n(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
    return false;
  },

  // ---- Adding plugins and sends from a wide strip ------------------------------------------

  /**
   * Where "+" loads a plugin: the first empty effect insert after the last one in use, so a new
   * plugin goes at the end of the chain; else the first empty one; undefined when all are full.
   */
  freeEffectSlot(ch) {
    const slots = ch.effectSlots;
    let last = -1;
    slots.forEach((sl, i) => { if (!sl.isEmpty) last = i; });
    return slots.slice(last + 1).find((sl) => sl.isEmpty) ?? slots.find((sl) => sl.isEmpty);
  },


  /** The first send that goes nowhere, where "+" adds one; undefined when all 8 are used. */
  freeSend(ch) {
    return ch.outputs.items
      .filter((o) => o.isSend && (o.destinations.value ?? []).length === 0)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))[0];
  },

  /** The buses a channel can send to: aux buses (not folders, cues or the master), not itself. */
  sendTargets(session, ch) {
    return session.channelsInOrder.filter((b) => b !== ch && AddOnLogic.kindOf(b) === 'bus');
  },

  /**
   * The installed plugins this slot takes, as LUNA's own browser offers them (only effects that
   * run in this channel's format, consoles for the console slot). Older LUNAs without that query
   * fall back to the whole catalog. Rows: { pluginId, name, manufacturer, categories }.
   */
  async pluginChoices(luna, slot) {
    try {
      return await slot.validPlugins();
    } catch {
      await luna.plugins.load().catch(() => undefined);
      return luna.plugins.items
        .map((p) => ({ pluginId: p.id, name: p.name.value ?? p.id, manufacturer: p.manufacturer?.value ?? '', categories: [...(p.categories ?? [])] }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
  },

  /**
   * Plugin rows matching `text` (every word in the name, maker or a category), grouped by their
   * first category in alphabetical order when there is no search text; one flat group otherwise.
   */
  groupPlugins(rows, text = '') {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = (r) => `${r.name} ${r.manufacturer} ${r.categories.join(' ')}`.toLowerCase();
    const hits = rows.filter((r) => words.every((w) => hay(r).includes(w)));
    if (words.length) return [{ title: null, rows: hits }];
    const groups = new Map();
    for (const r of hits) {
      const g = r.categories[0] ?? 'Other';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(r);
    }
    return [...groups.keys()].sort((a, b) => a.localeCompare(b)).map((title) => ({ title, rows: groups.get(title) }));
  },

  /** Load a plugin into a slot (the free one by default) and resolve once it is in. */
  async addPlugin(ch, pluginId, slot = AddOnLogic.freeEffectSlot(ch)) {
    if (!slot) throw new Error('No free insert on this channel');
    await slot.setPlugin(pluginId);
    return slot;
  },

  /**
   * Add a send to `bus` on the first free send, at -inf so nothing jumps in level. `bus` may be
   * { newName } to create the bus first, named as typed. Plain steps, not one batch: LUNA holds
   * a batch's changes until it ends, and assign waits to see its route. Resolves to { send, bus }.
   */
  async addSend(session, ch, bus) {
    const send = AddOnLogic.freeSend(ch);
    if (!send) throw new Error('All 8 sends on this channel are in use');
    await send.controls.load();
    // Level and mute first, while the send goes nowhere, so it never sounds at its old level.
    if ((send.gain.normalized.value ?? 0) > 0) await send.gain.normalized.set(0);
    if (send.mute.on) await send.mute.real.set(false);
    const target = bus && bus.newName !== undefined ? await session.newBus({ name: bus.newName.trim() || 'Bus' }) : bus;
    await send.assign(target.id);
    return { send, bus: target };
  },


  // ---- AB Monitor --------------------------------------------------------------------------
  // The A/B selector works on the same LUNA state as the AB Monitor Add On, so each follows the
  // other: A is the Main Output, B the cue that the MIX folder sends to. Switching mutes one bus
  // and unmutes the other.

  /** The MIX summing folder that AB Monitor prepares, if the session has one. */
  abMix(session) {
    return session.buses.items.find((b) => b.isFolder && (b.name.value ?? '').trim().toUpperCase() === 'MIX' && b.folderMode.value === 'summing');
  },

  /** Load MIX's cue sends and their controls, so abCue can read them. */
  async abLoad(session) {
    const mix = AddOnLogic.abMix(session);
    if (!mix) return;
    await mix.outputs.load().catch(() => undefined);
    await Promise.all([0, 1, 2, 3].map((i) => mix.outputs.byId(`cue_${i}`)?.controls.load().catch(() => undefined)));
  },

  /** B: the first cue bus that MIX sends to (send on and unmuted), or undefined. */
  abCue(session) {
    const mix = AddOnLogic.abMix(session);
    if (!mix) return undefined;
    for (let i = 0; i < 4; i++) {
      const out = mix.outputs.byId(`cue_${i}`);
      if (!out?.controls.byId('mute')) continue;
      const enabled = out.controls.byId('enabled') ? out.controls.get('enabled').on : true;
      if (enabled && !out.controls.get('mute').on) return session.buses.items.find((b) => b.busType.value === `cue_${i}`);
    }
    return undefined;
  },

  /** 'A', 'B', 'both' or 'none', from the Main Output's and B's mutes. */
  abState(session, cue) {
    if (!cue || !session.master) return 'none';
    const a = !session.master.mute.on;
    const b = !cue.mute.on;
    return a && b ? 'both' : a ? 'A' : b ? 'B' : 'none';
  },

  /** Listen on A or B, as one undo step: unmute that bus, mute the other. */
  async abListen(session, cue, which) {
    await session.transaction(`Compact Mixer: listen ${which}`, async () => {
      await session.master.mute.real.set(which !== 'A');
      await cue.mute.real.set(which !== 'B');
    });
  },
};

globalThis.AddOnLogic = AddOnLogic;
