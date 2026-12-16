// Compact Mixer: DOM wiring. Connects to LUNA, follows the focused session and draws a strip per
// channel that passes the filter. Narrow strips are a fader-meter lane with mute and solo; the
// selected channel and any pinned ones open wide with inserts, sends, an EQ curve and pan.
// Faders, pans and sends go through Luna.bindDrag / Luna.bindRange (one undo step per drag),
// meters move by transform only, and every listener is held in a Luna.Bindings that is released
// on rebuild.

(() => {
  const $ = (id) => document.getElementById(id);
  const status = $('status');
  const say = (text, err = false) => { status.textContent = text; status.classList.toggle('error', err); };
  const report = (e) => say(String(e?.message || e), true);

  // ---- Remembered view state (per viewer, namespaced by the Add On id) -----------------------
  const STORE_KEY = 'com.fedetrillo.compact_mixer.view';
  // The add-on's own colour, picked under the Look button.
  const ACCENTS = [['yellow', 'Yellow', '#ffd23f', '#ffd23f'], ['orange', 'Orange', '#ffa94d', '#ffa94d'], ['red', 'Red', '#ff6b6b', '#ff6b6b'], ['green', 'Green', '#2ee6a6', '#2ee6a6'], ['blue', 'Blue', '#4cc3ff', '#4cc3ff'], ['pink', 'Pink', '#ff86c8', '#ff86c8'], ['purple', 'Purple', '#c08bff', '#c08bff']];
  const loadView = () => {
    try {
      const v = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (v && Array.isArray(v.kinds)) return { filter: { ...AddOnLogic.emptyFilter(), ...v.filter, kinds: v.kinds }, tiny: !!v.tiny, grey: !!v.grey, tint: Number.isFinite(v.tint) ? v.tint : 0, masterLeft: !!v.masterLeft, dock: !!v.dock, color: ACCENTS.some(([c]) => c === v.color) ? v.color : 'blue' };
    } catch { /* storage unavailable or corrupt: start fresh */ }
    return { filter: AddOnLogic.emptyFilter(), tiny: false, grey: false, tint: 0, color: 'blue' };
  };
  const view = loadView();
  const saveView = () => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ filter: { query: view.filter.query, color: view.filter.color }, kinds: view.filter.kinds, tiny: view.tiny, grey: view.grey, tint: view.tint, masterLeft: !!view.masterLeft, dock: !!view.dock, color: view.color })); }
    catch { /* not fatal */ }
  };
  // Pinned (always wide) channels, per session.
  const pinKey = (s) => `${STORE_KEY}.pins.${s.uid}`;
  const loadPins = (s) => { try { return new Set(JSON.parse(localStorage.getItem(pinKey(s)) || '[]')); } catch { return new Set(); } };
  const savePins = (s, pins) => { try { localStorage.setItem(pinKey(s), JSON.stringify([...pins])); } catch { /* not fatal */ } };
  // Folders collapsed here, and mix snapshots, per session.
  const setKey = (s, what) => `${STORE_KEY}.${what}.${s.uid}`;
  const loadJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } };
  const saveJson = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* not fatal */ } };

  // ---- Toolbar -------------------------------------------------------------------------------
  const KIND_LABELS = { audio: 'Audio', instrument: 'Inst', bus: 'Bus', cue: 'Cue' };
  const kindsBox = $('kinds');
  for (const k of AddOnLogic.KINDS) {
    const b = document.createElement('button');
    b.className = 'chip'; b.dataset.kind = k; b.textContent = KIND_LABELS[k];
    b.onclick = (e) => {
      const f = view.filter;
      if (e.altKey) f.kinds = [k];                                   // Option-click: only this kind
      else f.kinds = f.kinds.includes(k) ? f.kinds.filter((x) => x !== k) : [...f.kinds, k];
      filterChanged();
    };
    kindsBox.append(b);
  }
  const search = $('search');
  search.value = view.filter.query;
  search.addEventListener('input', () => { view.filter.query = search.value; filterChanged(); });
  // Keys typed in the search box belong to the page, not to LUNA's shortcuts.
  search.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { search.value = ''; view.filter.query = ''; filterChanged(); search.blur(); }
  });
  $('reset').onclick = () => { view.filter = AddOnLogic.emptyFilter(); search.value = ''; filterChanged(); };
  const applyDensity = () => {
    document.body.classList.toggle('tiny', view.tiny);
    $('density').title = view.tiny ? 'Strip width: narrower (click for narrow)' : 'Strip width: narrow (click for narrower)';
    $('density').classList.toggle('on', view.tiny);
  };
  $('density').onclick = () => { view.tiny = !view.tiny; applyDensity(); saveView(); };
  // Theme: dark (black background) or grey (a lighter grey background), kept with the view.
  const applyTheme = () => {
    document.body.classList.toggle('grey', view.grey);
    document.body.classList.toggle('master-left', !!view.masterLeft);
    document.body.dataset.color = view.color;
    $('theme').title = 'Look: theme (dark or grey) and how much colour fills each strip';
    $('theme').classList.toggle('on', view.grey);
  };
  const applyTint = () => { document.body.style.setProperty('--tint', String((view.tint ?? 0) / 100)); };
  $('theme').onclick = () => {
    const p = openPop($('theme'), 'menu look');
    p.el.innerHTML = `<div class="chead">Theme</div>
      <div class="seg"><button data-t="dark">Dark</button><button data-t="grey">Grey</button></div>
      <div class="chead">Main Output</div>
      <div class="seg mside"><button data-m="left">Left</button><button data-m="right">Right</button></div>
      <div class="chead">Colour</div>
      <div class="accs">${ACCENTS.map(([c, name, a, b]) => `<button data-c="${c}" title="${name}" aria-label="${name}" style="--c:${a};background:linear-gradient(135deg,${a},${b})"></button>`).join('')}</div>
      <div class="chead">Strip colour <span class="tv"></span></div>
      <input class="tint" type="range" min="0" max="60" step="1">
      <div class="thint">How much of each channel's colour fills its strip</div>`;
    const seg = p.el.querySelectorAll('.seg button');
    const mark = () => seg.forEach((b) => b.classList.toggle('on', (b.dataset.t === 'grey') === view.grey));
    seg.forEach((b) => { b.onclick = () => { view.grey = b.dataset.t === 'grey'; applyTheme(); saveView(); mark(); }; });
    mark();
    const ms = p.el.querySelectorAll('.mside button');
    const markM = () => ms.forEach((b) => b.classList.toggle('on', (b.dataset.m === 'left') === !!view.masterLeft));
    ms.forEach((b) => { b.onclick = () => { view.masterLeft = b.dataset.m === 'left'; applyTheme(); saveView(); markM(); }; });
    markM();
    const accs = p.el.querySelectorAll('.accs button');
    const markC = () => accs.forEach((b) => b.classList.toggle('on', b.dataset.c === view.color));
    accs.forEach((b) => { b.onclick = () => { view.color = b.dataset.c; applyTheme(); saveView(); markC(); }; });
    markC();
    const r = p.el.querySelector('.tint'), tv = p.el.querySelector('.tv');
    r.value = String(view.tint ?? 0);
    const show = () => { tv.textContent = `${r.value}%`; };
    show();
    r.oninput = () => { view.tint = Number(r.value); applyTint(); show(); };
    r.onchange = () => saveView();
    r.onkeydown = (e) => e.stopPropagation();
    p.place();
  };
  applyTint();
  applyTheme();
  applyDensity();

  const renderToolbar = () => {
    for (const b of kindsBox.children) b.classList.toggle('on', view.filter.kinds.includes(b.dataset.kind));
    $('reset').disabled = AddOnLogic.isEmptyFilter(view.filter);
  };

  // ---- Connection and session ----------------------------------------------------------------
  let luna;
  let session;
  let built;
  let page = new Luna.Bindings();     // session-level listeners
  let meta = new Luna.Bindings();     // name/colour/mute/solo of every channel (for filter + counts)
  let strips = new Luna.Bindings();   // listeners and bindings of the strips on screen
  let filterChanged = () => { renderToolbar(); saveView(); };
  let collapsedId = null;             // a selected channel the user closed here
  let pins = new Set();               // channels kept wide
  let foldedFolders = new Set();             // folders collapsed here (their contents hidden)
  let nestDepth = 0;                  // deepest folder nesting among the shown strips
  let onFold = () => {};
  let groups = {};                    // fader groups: channel uid -> 1..8, per session
  let groupsOn = true;                // Groups button: off suspends every group
  let onGroupPick = () => {};
  let onNameClick = () => {};
  let onPinClick = () => {};
  let onDockClick = () => {};
  let rerender = () => {};
  let onMove = async () => {};
  let canMove = () => false;
  let flashId = null;                 // the channel just moved, to scroll to and flash
  const plugin = (id) => (id ? luna.plugins.byId(id) : undefined);
  const pluginName = (id) => plugin(id)?.name.value;

  /** Every slot holding a plugin, including the console and tape slots (LUNA Channel lives there). */
  const loadedSlots = (ch) => ch.effects.items.filter((sl) => !sl.isEmpty && !/^record_fx|sidechain/.test(sl.id));

  /** Load what a wide strip shows: sends and their controls, and every loaded plugin's parameters. */
  async function loadWide(ch) {
    await Promise.all([ch.effects.load(), ch.outputs.load()]).catch(() => undefined);
    await Promise.all([
      ...ch.outputs.items.filter((o) => o.isSend).map((o) => o.controls.load().catch(() => undefined)),
      // reload, not load: a slot can keep the controls of the plugin it held before (their values
      // then never move); LUNA's fresh list drops them.
      ...loadedSlots(ch).map((sl) => (sl.controls.reload ? sl.controls.reload() : sl.controls.load()).catch(() => undefined)),
    ]);
  }

  /**
   * What, when it changes, means the wide strips must be rebuilt: plugins in/out, sends routed.
   * Narrow strips show no plugins, so they are not watched: a session-wide change (the console
   * type swapped on every channel) rebuilds only the wide strips, and only once it settles.
   */
  const structureKey = (wides) => wides.map((ch) => {
    const slots = ch.effects.items.map((sl) => `${sl.pluginId.value ?? ''}:${sl.isEmpty || isIn(sl) ? 1 : 0}:${sl.isEmpty ? 0 : (sl.params?.length ?? 0)}`).join(',');
    return `${ch.id}[${slots}]${AddOnLogic.wideKey(ch)}`;
  }).join(';');
  const STRUCTURE_SETTLE_MS = 500;

  async function build() {
    const s = luna.sessions.current();
    if (s && s === built) return;
    built = s;
    session = s;
    page.dispose(); meta.dispose(); strips.dispose(); eqLarge?.close();
    page = new Luna.Bindings(); meta = new Luna.Bindings();
    const group = strips = new Luna.Bindings();
    $('strips').replaceChildren(); $('masterBox').replaceChildren();
    if (!s) { say('no session open in LUNA'); return; }
    await s.ready();
    if (s !== built) return;
    pins = loadPins(s);
    foldedFolders = new Set(loadJson(setKey(s, 'foldedFolders'), []));
    onFold = (folder) => {
      if (foldedFolders.has(folder.id)) foldedFolders.delete(folder.id); else foldedFolders.add(folder.id);
      saveJson(setKey(s, 'foldedFolders'), [...foldedFolders]);
      void group.whenIdle(render);
    };
    bindSnapshots(s);
    collapsedId = null;
    say(s.name.value ?? '');
    page.on(s.name, () => say(s.name.value ?? ''));

    bindTransport(s);
    rerender = () => void group.whenIdle(render);

    // Fader groups 1-8: the faders of a group move together by the same dB. Option/Alt while
    // dragging moves one alone; the Groups button suspends them all.
    groups = loadJson(setKey(s, 'groups'), {});
    const renderGroupsBtn = () => {
      const b = $('link');
      b.classList.toggle('on', groupsOn);
      b.classList.toggle('off', !groupsOn);
      b.textContent = groupsOn ? 'Groups' : 'Groups off';
      b.title = groupsOn ? 'Fader groups are on: faders in the same group move together. Click to suspend every group.' : 'Fader groups are suspended: every fader moves alone. Click to turn them back on.';
      document.body.classList.toggle('groups-off', !groupsOn);
    };
    $('link').onclick = () => { groupsOn = !groupsOn; renderGroupsBtn(); };
    renderGroupsBtn();
    onGroupPick = (ch, g) => {
      if (g) groups[ch.id] = g; else delete groups[ch.id];
      saveJson(setKey(s, 'groups'), groups);
      void group.whenIdle(render);
    };
    // Families by name: once per session with no fader groups yet, offer to group (and colour)
    // drums, bass, guitars, keys, vocals... by their names. Grouping is Compact Mixer's own;
    // colouring changes LUNA's track colours, as one undo step.
    const offerFamilies = (asked = false) => {
      const askedKey = setKey(s, 'famAsked');
      if (!asked && (Object.keys(groups).length || loadJson(askedKey, false))) return;
      const plan = AddOnLogic.familyPlan(AddOnLogic.channels(s).filter((c) => !['master', 'other', 'cue'].includes(AddOnLogic.kindOf(c))));
      if (plan.families.length < (asked ? 1 : 2)) { if (asked) say('No track names here say drums, bass, guitars, keys, vocals or FX'); return; }
      document.querySelector('.famask')?.remove();
      const bar = document.createElement('div'); bar.className = 'famask';
      const names = plan.families.map((f) => `${AddOnLogic.FAMILY_NAMES[f.key]} (${f.ids.length})`).join(', ');
      bar.innerHTML = '<span class="ft"></span><button class="pbtn on fgc">Group and colour</button><button class="pbtn fg">Group only</button><button class="pbtn fx">No, thanks</button>';
      bar.querySelector('.ft').textContent = `${Object.keys(groups).length ? 'Replace the fader groups by name?' : 'Group the faders by name?'} ${names}`;
      const done = () => { saveJson(askedKey, true); bar.remove(); };
      const apply = async (colour) => {
        done();
        for (const k of Object.keys(groups)) delete groups[k];
        Object.assign(groups, plan.groups); saveJson(setKey(s, 'groups'), groups);
        if (colour) {
          const byId = new Map(AddOnLogic.channels(s).map((c) => [c.id, c]));
          await s.transaction('Compact Mixer: colour by name', async () => {
            await Promise.all(plan.families.flatMap((f) => f.ids.map((id) => byId.get(id)?.color.set(AddOnLogic.FAMILY_COLORS[f.key])).filter(Boolean)));
          }).catch(report);
        }
        say(`Grouped ${Object.keys(plan.groups).length} channels in ${plan.families.length} groups${colour ? ' and coloured them' : ''}. Right-click a channel's group to change it.`);
        void group.whenIdle(render);
      };
      bar.querySelector('.fgc').onclick = () => void apply(true);
      bar.querySelector('.fg').onclick = () => void apply(false);
      bar.querySelector('.fx').onclick = done;
      document.body.append(bar);
    };
    setTimeout(offerFamilies, 1500);
    $('byName').onclick = () => offerFamilies(true);
    $('clearSolo').onclick = () => AddOnLogic.clearSolos(s).catch(report);
    $('unmute').onclick = () => AddOnLogic.unmuteAll(s).catch(report);

    const renderCounts = () => {
      const { soloed, muted } = AddOnLogic.counts(s);
      const cs = $('clearSolo'); cs.textContent = `S ${soloed}`; cs.classList.toggle('active', soloed > 0); cs.disabled = soloed === 0;
      const um = $('unmute'); um.textContent = `M ${muted}`; um.classList.toggle('active', muted > 0); um.disabled = muted === 0;
    };

    const renderColors = () => {
      const box = $('colors');
      const colors = AddOnLogic.colors(s, view.filter.kinds);
      if (view.filter.color && !colors.includes(view.filter.color)) view.filter.color = null;
      box.replaceChildren(...colors.map((c) => {
        const d = document.createElement('button');
        d.className = 'dot'; d.style.background = c; d.title = 'Only this colour';
        d.classList.toggle('on', view.filter.color === c);
        d.onclick = () => { view.filter.color = view.filter.color === c ? null : c; filterChanged(); };
        return d;
      }));
    };

    const renderSelection = () => {
      const sel = new Set(s.context.selectionTracks.value ?? []);
      for (const el of document.querySelectorAll('.strip')) {
        el.classList.toggle('selected', sel.has(el.dataset.id));
      }
    };

    // Which strips are wide: the selected one (unless closed here) and the pinned ones.
    let selectedWide = null;
    let renderedKey = '';
    const selectionChanged = () => {
      const next = AddOnLogic.expandedId(s, AddOnLogic.shown(s, view.filter, foldedFolders), collapsedId);
      if (next !== selectedWide) void group.whenIdle(render);
      else renderSelection();
    };
    page.on(s.context.selectionTracks, () => { collapsedId = null; if ((s.context.selectionTracks.value ?? []).length) masterOpen = false; selectionChanged(); });
    page.on(s.context.lastSelectedTrack, selectionChanged);

    // Name click: select in LUNA (opens wide), or close/reopen the selected one here.
    onNameClick = (ch, e) => {
      // The main output is not a LUNA selection: a click opens or closes it here.
      if (AddOnLogic.kindOf(ch) === 'master') { masterOpen = !masterOpen; void group.whenIdle(render); return; }
      // Cmd/Ctrl-click adds or removes a channel, Shift-click a run of them, as in LUNA.
      const toggle = !!(e && (e.metaKey || e.ctrlKey)), range = !!(e && e.shiftKey);
      if (toggle || range) {
        const cur = s.context.selectionTracks.value ?? [];
        const next = AddOnLogic.clickSelection(cur, s.context.lastSelectedTrack.value ?? cur.at(-1), ch, AddOnLogic.shown(s, view.filter, foldedFolders), { toggle, range });
        collapsedId = null;
        s.context.selectionTracks.set(next).then(() => (next.includes(ch.id) ? s.context.lastSelectedTrack.set(ch.id) : undefined)).catch(report);
        return;
      }
      if (pins.has(ch.id)) { AddOnLogic.select(s, ch).catch(report); return; }
      const selected = (s.context.selectionTracks.value ?? []).includes(ch.id);
      if (!selected) { collapsedId = null; AddOnLogic.select(s, ch).catch(report); return; }
      collapsedId = selectedWide === ch.id ? ch.id : null;
      if (collapsedId === null && s.context.lastSelectedTrack.value !== ch.id) AddOnLogic.select(s, ch).catch(report);
      void group.whenIdle(render);
    };
    // A click on empty space in the mixer clears the selection, as in LUNA's mixer, so the
    // selected channel goes back to narrow.
    // Anywhere that is not a channel, a control, a menu or the panel counts as empty: with many
    // channels the strips fill the mixer and leave no gap to click.
    const onEmptyClick = (e) => {
      if (e.button !== 0 || !(e.target instanceof Element)) return;
      if (e.target.closest('.strip, #dock, button, input, select, textarea, label, a, [contenteditable], .pop, .eqoverlay, .knobpick, .bandmap, [role="dialog"], .tour-veil, .tour-tip')) return;
      if (menuWasOpen) return;   // that click only closed a menu
      if (masterOpen) { masterOpen = false; void group.whenIdle(render); return; }
      if ((s.context.selectionTracks.value ?? []).length === 0) { if (selectedWide) { collapsedId = selectedWide; void group.whenIdle(render); } return; }
      s.context.selectionTracks.set([]).catch(report);
    };
    // Esc does the same, when no menu or window of ours is open.
    const onEsc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.pop, .eqoverlay, .knobpick, .tour-tip')) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      onEmptyClick({ button: 0, target: document.body });
    };
    window.addEventListener('keydown', onEsc);
    page.add(() => window.removeEventListener('keydown', onEsc));
    let menuWasOpen = false;
    const onDown = () => { menuWasOpen = !!document.querySelector('.pop, .eqoverlay, .knobpick'); };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('click', onEmptyClick);
    page.add(() => { document.removeEventListener('click', onEmptyClick); document.removeEventListener('pointerdown', onDown, true); });

    // Pin: keep a channel wide whatever is selected (a drum bus wide, its tracks narrow).
    onPinClick = (ch) => {
      if (pins.has(ch.id)) pins.delete(ch.id); else pins.add(ch.id);
      savePins(s, pins);
      void group.whenIdle(render);
    };
    // Dock: the selected channel opens in a wide panel on the right instead of in place.
    onDockClick = (closeIt = false) => {
      view.dock = closeIt ? false : !view.dock;
      saveView();
      void group.whenIdle(render);
    };

    let masterOpen = false;
    // Strips: rebuilt through whenIdle, so never mid-drag.
    const render = async () => {
      const list = AddOnLogic.shown(s, view.filter, foldedFolders);
      await Promise.all(list.map((ch) => Promise.all([ch.loadStrip(), ch.controls.load()]).catch(() => undefined)));
      const selId = AddOnLogic.expandedId(s, list, collapsedId);
      nestDepth = Math.max(0, ...list.map((ch) => AddOnLogic.ancestors(s, ch).length + (ch.isFolder ? 1 : 0)));
      const masterCh = masterOpen ? list.find((ch) => AddOnLogic.kindOf(ch) === 'master') : null;
      const selAny = masterCh ?? (selId ? list.find((ch) => ch.id === selId) : null);
      // The panel on the right is optional: the selected channel opens there only when the user
      // asked for it (the panel button on a wide strip); otherwise it opens wide in place.
      const docked = !!view.dock && !!selAny;
      const selCh = docked ? selAny : null;
      const wideSet = new Set(list.filter((ch) => pins.has(ch.id) || (!docked && ch === selAny)).map((ch) => ch.id));
      await Promise.all([...list.filter((ch) => wideSet.has(ch.id)), ...(selCh ? [selCh] : [])].map(loadWide));
      if (s !== built) return;
      if (group.busy) { void group.whenIdle(render); return; }
      group.clear();
      selectedWide = selId;
      const wides = list.filter((ch) => wideSet.has(ch.id) || ch === selCh);
      renderedKey = structureKey(wides);
      // Rebuild the wide strips when a plugin is loaded, removed or bypassed, or a send routed:
      // once the changes have stopped for a moment, not at every step of a swap.
      let settleTimer = 0;
      const recheck = () => {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => { if (structureKey(wides) !== renderedKey) void group.whenIdle(render); }, STRUCTURE_SETTLE_MS);
      };
      group.add(() => clearTimeout(settleTimer));
      for (const ch of wides) {
        for (const sl of ch.effects.items) { group.on(sl.pluginId, recheck); group.on(sl.in, recheck); }
        for (const o of ch.outputs.items.filter((o) => o.isSend)) group.on(o.destinations, recheck);
      }
      const master = list.filter((ch) => AddOnLogic.kindOf(ch) === 'master');
      const rest = list.filter((ch) => AddOnLogic.kindOf(ch) !== 'master');
      const total = AddOnLogic.channels(s).filter((ch) => !['master', 'other'].includes(AddOnLogic.kindOf(ch))).length;
      $('count').textContent = `${rest.length} / ${total}`;
      const make = (ch) => strip(s, ch, group, wideSet.has(ch.id), pins.has(ch.id));
      if (rest.length) $('strips').replaceChildren(...rest.map(make));
      else {
        const e = document.createElement('div'); e.id = 'empty'; e.textContent = 'No channel matches the filter.';
        $('strips').replaceChildren(e);
      }
      $('masterBox').replaceChildren(...master.map(make));
      $('dock').replaceChildren(...(selCh ? [panel(s, selCh, group)] : []));
      document.body.classList.toggle('docked', !!selCh);
      for (const el of document.querySelectorAll('.strip')) el.attach?.();
      renderRuler();
      renderSelection();
      const focusId = flashId ?? selId;
      const focusEl = document.querySelector(`.strip[data-id="${CSS.escape(focusId ?? '')}"]`);
      focusEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (flashId && focusEl) focusEl.classList.add('moved');
      flashId = null;
    };

    // Everything the filter, colours and counts depend on, for every channel (not just shown ones).
    const watchAll = async () => {
      meta.clear();
      const all = AddOnLogic.channels(s);
      await Promise.all(all.map((ch) => Promise.all([ch.loadStrip(), ch.controls.load()]).catch(() => undefined)));
      if (s !== built) return;
      for (const ch of all) {
        meta.on(ch.name, () => { if (view.filter.query.trim()) void group.whenIdle(render); });
        meta.on(ch.color, () => { renderColors(); if (view.filter.color) void group.whenIdle(render); });
        meta.on(ch.order, orderChanged);         // moved here or in LUNA
        meta.on(ch.folderUid, orderChanged);
        const solo = AddOnLogic.soloOf(ch); const mute = AddOnLogic.muteOf(ch);
        if (solo) meta.on(solo.real, renderCounts);
        if (mute) meta.on(mute.real, renderCounts);
      }
      renderColors(); renderCounts();
    };

    // A move changes several channels' order at once: rebuild once, a moment later.
    let orderTimer;
    const orderChanged = () => { clearTimeout(orderTimer); orderTimer = setTimeout(() => void group.whenIdle(render), 40); };
    page.add(() => clearTimeout(orderTimer));

    // Move a channel one step left or right in LUNA, among the channels this view shows.
    onMove = async (ch, dir) => {
      const shown = new Set(AddOnLogic.shown(s, view.filter, foldedFolders).map((c) => c.id));
      try {
        const moved = await AddOnLogic.move(s, ch, dir, shown);
        if (!moved) return;
        flashId = ch.id;
      } catch (e) { report(e); }
    };
    canMove = (ch, dir) => !!AddOnLogic.moveTarget(s, ch, dir, new Set(AddOnLogic.shown(s, view.filter, foldedFolders).map((c) => c.id)));
    // Option + ←/→ moves the channel selected in LUNA.
    const onKey = (e) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      const id = s.context.lastSelectedTrack.value ?? (s.context.selectionTracks.value ?? [])[0];
      const ch = id && AddOnLogic.channels(s).find((c) => c.id === id);
      if (!ch || !AddOnLogic.movable(ch)) return;
      e.preventDefault(); e.stopPropagation();
      void onMove(ch, e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey, true);
    page.add(() => window.removeEventListener('keydown', onKey, true));

    let resizeTimer;
    page.add(((fn) => { window.addEventListener('resize', fn); return () => window.removeEventListener('resize', fn); })(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => void group.whenIdle(render), 250);
    }));

    filterChanged = () => { renderToolbar(); renderColors(); saveView(); void group.whenIdle(render); };
    const channelsChanged = async () => { await watchAll(); await group.whenIdle(render); };
    page.on(s.tracks, () => void channelsChanged());
    page.on(s.buses, () => void channelsChanged());
    renderToolbar();
    await channelsChanged();
  }

  // ---- One strip -----------------------------------------------------------------------------
  const PIN_SVG = '<svg viewBox="0 0 12 12" width="10" height="10"><path d="M4 1h4l-.6 3.2L9.5 6.5v1h-3V11L6 11.6 5.5 11V7.5h-3v-1l2.1-2.3z" fill="currentColor"/></svg>';

  function strip(s, ch, bindings, wide = false, pinned = false, inDock = false) {
    const info = AddOnLogic.info(ch);
    const el = document.createElement('div');
    el.className = `strip ${info.kind}${wide ? ' wide' : ''}${pinned ? ' pinned' : ''}${inDock ? ' indock' : ''}`;
    el.dataset.id = ch.id;
    const faderCol = `
      <div class="peak"></div>
      <div class="lane"><div class="bars"></div><div class="ticks"></div><div class="hline"></div><div class="cap"></div></div>
      <div class="db"></div>
      <button class="grp" type="button"></button>
      <div class="buttons"></div>`;
    el.innerHTML = wide ? `
      <div class="color"></div>
      <div class="head"><div class="name"></div></div>
      <div class="cols">
        <div class="side">
          <div class="sec"><div class="h">Inserts</div><div class="inserts"></div></div>
          <div class="sec eqsec"><div class="h">EQ <span class="eqname"></span></div><div class="eq"></div></div>
          <div class="sec"><div class="h">Sends</div><div class="sends"></div></div>
          <div class="sec pansec"><div class="h">Pan <span class="panlabel"></span></div><div class="pans"></div></div>
        </div>
        <div class="fadercol">${faderCol}</div>
      </div>` : `
      <div class="color"></div>
      <div class="head"><div class="name"></div></div>
      ${faderCol}`;

    // Folder nesting: one band per level, in each folder's colour, above the strip's own colour,
    // so a folder and everything inside it share a bracket. A folder has a fold button.
    const chain = AddOnLogic.ancestors(s, ch);
    if (ch.isFolder) chain.push(ch);
    if (nestDepth > 0 && info.kind !== 'master') {
      const nest = document.createElement('div');
      nest.className = 'nest';
      for (let i = 0; i < nestDepth; i++) {
        const band = document.createElement('i');
        const f = chain[i];
        if (f) {
          band.style.background = AddOnLogic.cssColor(f.color.value) ?? '#6a6a74';
          band.title = `In ${f.name.value ?? 'folder'}`;
          if (f === ch) band.className = 'start';
        }
        nest.append(band);
      }
      el.prepend(nest);
    }
    const colorBar = el.querySelector('.color');
    const renderColor = () => {
      const c = AddOnLogic.cssColor(ch.color.value);
      colorBar.style.background = c ?? (info.kind === 'master' ? 'var(--accent)' : '#555');
      if (c) el.style.setProperty('--c', c); else el.style.removeProperty('--c');   // the strip's tint
    };
    if (info.kind !== 'master') {
      colorBar.title = 'Click to change the colour (all selected channels when several are selected)';
      colorBar.onclick = (e) => { e.stopPropagation(); openColorMenu(colorBar, ch); };
    }
    renderColor();
    bindings.on(ch.color, renderColor);

    const name = el.querySelector('.name');
    const renderName = () => { const n = ch.name.value ?? ch.id; name.textContent = n; name.title = `${n} (${info.kind})`; };
    renderName();
    bindings.on(ch.name, renderName);
    if (ch.isFolder) {
      const shut = foldedFolders.has(ch.id);
      const n = AddOnLogic.folderSize(s, ch);
      const fold = document.createElement('button');
      fold.className = `fold${shut ? ' shut' : ''}`;
      fold.textContent = shut ? `▸ ${n}` : '▾';
      fold.title = shut ? `Show the ${n} channels inside ${ch.name.value ?? 'this folder'}` : `Hide what is inside ${ch.name.value ?? 'this folder'}`;
      fold.onclick = (e) => { e.stopPropagation(); onFold(ch); };
      el.querySelector('.head').append(fold);
      el.classList.toggle('shut', shut);
    }
    if (info.kind === 'master') {
      name.onclick = (e) => onNameClick(ch, e);
      name.style.cursor = 'pointer';
      name.title += wide ? ' — click to close' : ' — click to open its inserts';
    }
    if (info.kind !== 'master') {
      name.onclick = (e) => onNameClick(ch, e);
      name.oncontextmenu = (e) => { e.preventDefault(); openColorMenu(e, ch); };
      name.title += `${wide && !pinned ? ' — click to narrow' : ' — click to select'}; Cmd/Ctrl-click or Shift-click to select several`;
      const pin = document.createElement('button');
      pin.className = `pin${pinned ? ' on' : ''}`;
      pin.innerHTML = PIN_SVG;
      pin.title = pinned ? 'Unpin: back to narrow' : 'Pin wide: keep this channel wide';
      pin.onclick = (e) => { e.stopPropagation(); onPinClick(ch); };
      const head = el.querySelector('.head');
      if (wide && AddOnLogic.movable(ch)) {
        const mk = (dir, label, title) => {
          const b = document.createElement('button');
          b.className = 'mv'; b.textContent = label; b.title = title;
          b.disabled = !canMove(ch, dir);
          b.onclick = (e) => { e.stopPropagation(); void onMove(ch, dir); };
          return b;
        };
        head.prepend(mk(-1, '◀', 'Move left in LUNA (Option+←)'));
        head.append(mk(1, '▶', 'Move right in LUNA (Option+→)'));
      }
      if (wide && !inDock) {
        const dk = document.createElement('button');
        dk.className = `dockbtn${inDock ? ' on' : ''}`;
        dk.innerHTML = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="9" y="3.2" width="4.8" height="9.6" rx="1" fill="currentColor"/></svg>';
        dk.title = 'Open this channel in the panel on the right (EQ, inserts, knobs)';
        dk.setAttribute('aria-label', dk.title);
        dk.onclick = (e) => { e.stopPropagation(); onDockClick(); };
        head.append(dk);
      }
      if (!inDock) head.append(pin);
      else {
        const x = document.createElement('button');
        x.className = 'dockx'; x.textContent = '×'; x.title = 'Close the panel'; x.setAttribute('aria-label', 'Close the panel');
        x.onclick = (e) => { e.stopPropagation(); onDockClick(true); };
        head.append(x);
      }
    }
    if (wide) { fillWide(ch, el, bindings); widePan(ch, el, bindings); }

    // ---- Fader lane = meter --------------------------------------------------------------
    // The whole lane shows the level; the fader is only the thin cap line. Both use the gain
    // fader's taper, so the bar reaches the cap's dB mark when the level is at that many dBFS.
    const lane = el.querySelector('.lane');
    const bars = lane.querySelector('.bars');
    const cap = lane.querySelector('.cap');
    const ticks = lane.querySelector('.ticks');
    const taper = AddOnLogic.taperOf(ch);          // the fader line's scale
    const gradient = AddOnLogic.meterGradient();    // the meter's: audio dBFS, 0 at the top
    const n = Math.max(1, ch.meter.numStreams.value ?? 1);
    const streams = Array.from({ length: n }, () => {
      const st = document.createElement('div'); st.className = 'stream'; st.innerHTML = '<i><u></u></i><b></b>';
      st.firstChild.firstChild.style.background = gradient;
      bars.append(st); return st;
    });

    // Audio-scale marks (dBFS), as on LUNA's meters; numbers only on the master, where there is room.
    for (const mark of AddOnLogic.METER_MARKS) {
      const t = document.createElement('div');
      t.className = `tick${mark === 0 ? ' zero' : ''}`;
      t.style.bottom = `${(AddOnLogic.meterPos(mark) * 100).toFixed(2)}%`;
      if (info.kind === 'master' && mark !== 0) { const l = document.createElement('span'); l.textContent = String(-mark); t.append(l); }
      ticks.append(t);
    }

    // Hover: a line across the lane and its dB on the ruler, to read where a level sits.
    const hline = lane.querySelector('.hline');
    lane.addEventListener('pointermove', (e) => {
      const r = lane.getBoundingClientRect();
      const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      hline.style.top = `${(y * 100).toFixed(2)}%`;
      if (!lane.classList.contains('dragging')) showRulerHover(1 - y);
    });
    lane.addEventListener('pointerleave', () => showRulerHover(null));

    // The cap: a full-lane layer whose top edge is the line, moved by transform only.
    const placeCap = (v) => { cap.style.transform = `translateY(${((1 - Math.min(1, Math.max(0, v))) * 100).toFixed(2)}%)`; };
    placeCap(ch.gain.normalized.value ?? 0);
    // Group chip: which fader group (1-8) the channel is in; click to choose.
    const grp = el.querySelector('.grp');
    if (grp) {
      const g = groups[ch.id];
      if (info.kind === 'cue' || info.kind === 'master') grp.remove();
      else {
        grp.textContent = g ? String(g) : '';
        grp.classList.toggle('set', !!g);
        if (g) grp.style.setProperty('--g', AddOnLogic.GROUP_COLORS[g - 1]);
        grp.title = g ? `Fader group ${g}: moves with the other channels of group ${g}. Click to change.` : 'No fader group. Click to put this channel in a group (1-8).';
        if (g) el.style.setProperty('--g', AddOnLogic.GROUP_COLORS[g - 1]);
        el.classList.toggle('grouped', !!g);
        grp.onclick = (e) => { e.stopPropagation(); openGroupMenu(grp, ch); };
      }
    }
    const db = el.querySelector('.db');
    const renderDb = () => { db.textContent = ch.gain.display.value ?? ''; };
    renderDb();
    bindings.on(ch.gain.display, renderDb);

    // Dragging anywhere on the lane moves the cap by the same distance (no jump on click), as
    // one undo step; double-click resets to LUNA's default, arrows nudge. pixelsPerUnit is the
    // lane's height, known once the strip is on screen: attach() runs after it is inserted.
    // Link: dragging a selected channel's fader moves the other selected ones by the same dB.
    let linked = null;   // while dragging: { from, others: [{ gain, taper, from }] }
    const startLink = (e) => {
      linked = null;
      if (!groupsOn || e?.altKey) return;
      const others = AddOnLogic.groupMates(s, groups, ch).map((c) => ({ gain: c.gain, taper: AddOnLogic.taperOf(c), from: c.gain.normalized.value ?? 0 }));
      if (!others.length) return;
      for (const o of others) o.gain.begin();
      linked = { from: ch.gain.normalized.value ?? 0, others };
    };
    const endLink = () => { if (linked) for (const o of linked.others) o.gain.end(); linked = null; };
    const onFader = (v) => {
      placeCap(v);
      if (!linked) return;
      for (const o of linked.others) o.gain.normalized.set(AddOnLogic.linkedValue(taper, linked.from, v, o.taper, o.from)).catch(report);
    };
    // Reset to 0 dB: Option/Alt-click or double-click, for the whole group when it has one.
    let downAt = null;
    lane.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; }, true);
    lane.addEventListener('click', (e) => {
      const still = downAt && Math.abs(e.clientX - downAt.x) < 3 && Math.abs(e.clientY - downAt.y) < 3;
      if (e.altKey && still) AddOnLogic.resetGrouped(s, groups, ch, groupsOn).catch(report);
    });
    lane.addEventListener('dblclick', () => AddOnLogic.resetGrouped(s, groups, ch, groupsOn).catch(report));
    const attach = () => {
      Luna.bindDrag(lane, ch.gain, {
        bindings, label: `${ch.name.value ?? ch.id} volume`, axis: 'y',
        pixelsPerUnit: Math.max(60, lane.clientHeight), step: 0.005, render: onFader,
        onBegin: (e) => { lane.classList.add('dragging'); startLink(e); },
        onEnd: () => { lane.classList.remove('dragging'); endLink(); },
        onError: report, reset: false,
      });
    };

    // Levels, held-peak lines (1.5 s), clip outline, and a numeric peak readout that holds the
    // highest level until clicked.
    const peakEl = el.querySelector('.peak');
    const held = streams.map(() => ({ value: 0, at: 0 }));
    const HOLD_MS = 1500;
    let maxLevel = 0;
    const renderPeakText = () => {
      const d = AddOnLogic.levelDb(maxLevel);
      peakEl.textContent = maxLevel > 0 ? AddOnLogic.formatDb(d) : '';
      peakEl.classList.toggle('hot', d > -0.05);
    };
    peakEl.title = 'Highest level since the last click (dBFS). Click to reset.';
    peakEl.onclick = () => { maxLevel = 0; renderPeakText(); lane.classList.remove('clip'); };
    const off = (pos) => `${((1 - pos) * 100).toFixed(2)}%`;
    bindings.add(ch.meter.onChange(() => {
      const levels = ch.meter.level.value ?? [];
      const now = performance.now();
      let loudest = 0;
      streams.forEach((st, i) => {
        const level = levels[i] ?? 0;
        if (level > loudest) loudest = level;
        const pos = AddOnLogic.meterPosition(level);
        st.firstChild.style.transform = `translateY(${off(pos)})`;
        st.firstChild.firstChild.style.transform = `translateY(-${off(pos)})`;
        const h = held[i];
        if (pos >= h.value || now - h.at > HOLD_MS) { h.value = pos; h.at = now; st.lastChild.style.transform = `translateY(${off(pos)})`; }
      });
      if (loudest > maxLevel) { maxLevel = loudest; renderPeakText(); }
    }));
    bindings.on(ch.meter.clip, () => { if ((ch.meter.clip.value ?? []).some(Boolean)) lane.classList.add('clip'); });


    // Mute and solo: one click, one undo step.
    const buttons = el.querySelector('.buttons');
    const mute = AddOnLogic.muteOf(ch);
    const solo = AddOnLogic.soloOf(ch);
    if (mute) {
      const b = document.createElement('button'); b.className = 'mute'; b.textContent = 'M'; b.title = 'Mute';
      const r = () => b.classList.toggle('on', mute.on); r(); bindings.on(mute.real, r);
      b.onclick = (e) => AddOnLogic.toggleGrouped(s, groups, ch, 'mute', groupsOn && !e.altKey).catch(report);
      buttons.append(b);
    }
    if (solo) {
      const b = document.createElement('button'); b.className = 'solo'; b.textContent = 'S'; b.title = 'Solo';
      const r = () => b.classList.toggle('on', solo.on); r(); bindings.on(solo.real, r);
      b.onclick = (e) => AddOnLogic.toggleGrouped(s, groups, ch, 'solo', groupsOn && !e.altKey).catch(report);
      buttons.append(b);
    }
    el.attach = attach;
    return el;
  }

  // ---- Wide strip: inserts, EQ, sends, pan -------------------------------------------------------
  function fillWide(ch, el, bindings) {
    const insBox = el.querySelector('.inserts');
    const rows = AddOnLogic.inserts(ch, pluginName);
    if (rows.length === 0) insBox.innerHTML = '<div class="none">No inserts</div>';
    for (const { slot, name, error, place } of rows) {
      const row = document.createElement('div');
      row.className = `ins${place ? ` place-${place}` : ''}`;
      // Power: IN/OUT through setIn, which drives the plugin's own bypass control (fact 29).
      const pwr = document.createElement('button');
      pwr.className = 'pwr'; pwr.title = 'In / bypass';
      const renderIn = () => { pwr.classList.toggle('on', isIn(slot)); row.classList.toggle('bypassed', !isIn(slot)); };
      renderIn(); bindIn(bindings, slot, renderIn);
      pwr.onclick = () => toggleIn(slot).catch(report);
      // Name: opens and closes the plugin's window in LUNA; lit while it is open.
      const nm = document.createElement('button');
      nm.className = 'pname';
      nm.innerHTML = '<span class="pt"></span><span class="open-ic">↗</span>';
      nm.firstChild.textContent = name;
      if (place) { const tag = document.createElement('span'); tag.className = 'place'; tag.textContent = place; nm.prepend(tag); }
      nm.title = error ? `${name}: ${error}` : `Open ${name} (click again to close)`;
      if (error) nm.classList.add('err');
      const renderOpen = () => nm.classList.toggle('open', slot.editorOpen.value === true);
      renderOpen(); bindings.on(slot.editorOpen, renderOpen);
      nm.onclick = () => {
        const opening = slot.editorOpen.value !== true;
        (opening ? slot.openEditor() : slot.closeEditor()).catch((e) => report(`${name} (${slot.id}): ${opening ? 'could not open' : 'could not close'} — ${e?.code ?? ''} ${e?.message ?? e}`));
      };
      row.append(pwr, nm);
      // Effect inserts can change places: drag one onto another, or Move up / down.
      const used = ch.effectSlots.filter((sl) => !sl.isEmpty);
      const pos = used.indexOf(slot);
      const move = (to) => {
        say(`Moving ${name}…`);
        AddOnLogic.movePlugin(session, ch, pos, to).then(() => say(`Moved ${name}`)).catch(report);
      };
      if (pos >= 0 && used.length > 1) {
        row.draggable = true;
        row.dataset.pos = String(pos);
        row.ondragstart = (e) => { e.dataTransfer.setData('text/x-cm-insert', `${ch.id}:${pos}`); e.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); };
        row.ondragend = () => row.classList.remove('dragging');
        row.ondragover = (e) => { if ([...e.dataTransfer.types].includes('text/x-cm-insert')) { e.preventDefault(); row.classList.add('dropto'); } };
        row.ondragleave = () => row.classList.remove('dropto');
        row.ondrop = (e) => {
          e.preventDefault(); row.classList.remove('dropto');
          const [cid, p] = (e.dataTransfer.getData('text/x-cm-insert') || '').split(':');
          if (cid !== ch.id || Number(p) === pos) return;
          const name0 = used[Number(p)] ? AddOnLogic.slotName(used[Number(p)], pluginName) : '';
          say(`Moving ${name0}…`);
          AddOnLogic.movePlugin(session, ch, Number(p), pos).then(() => say(`Moved ${name0}`)).catch(report);
        };
      }
      row.oncontextmenu = (e) => {
        e.preventDefault();
        openMenu(e, [
          ...(pos > 0 ? [{ label: 'Move up', run: () => move(pos - 1) }] : []),
          ...(pos >= 0 && pos < used.length - 1 ? [{ label: 'Move down', run: () => move(pos + 1) }] : []),
          { label: 'Replace…', run: () => { if (slot.editorOpen.value === true) slot.closeEditor({ timeoutMs: 3000 }).catch(() => undefined); openPluginPicker(nm, ch, slot, name); } },
          { label: isIn(slot) ? 'Bypass' : 'Turn on', run: () => toggleIn(slot).catch(report) },
          { label: 'Remove', danger: true, run: () => { say(`Removing ${name}…`); AddOnLogic.removePlugin(slot).then(() => say(`Removed ${name}`)).catch(report); } },
        ]);
      };
      insBox.append(row);
    }
    const free = AddOnLogic.freeEffectSlot(ch);
    if (free) {
      const add = document.createElement('button');
      add.className = 'addrow'; add.textContent = '+ Plugin';
      add.title = 'Load a plugin in the next free insert';
      add.onclick = () => openPluginPicker(add, ch, free);
      insBox.append(add);
    }

    drawEq(ch, el, bindings);

    const sendBox = el.querySelector('.sends');
    const sends = AddOnLogic.sends(ch);
    if (sends.length === 0) sendBox.innerHTML = '<div class="none">No sends</div>';
    for (const { send, to } of sends) {
      const row = document.createElement('div');
      row.className = 'send';
      row.innerHTML = '<div class="top"><span class="to"></span><span class="sdb"></span></div><div class="bot"><input type="range" min="0" max="1000" step="1"><button class="smute" title="Mute send">M</button><button class="spre" title="Pre-fader">P</button></div>';
      row.querySelector('.to').textContent = to;
      row.querySelector('.to').title = to;
      const range = row.querySelector('input');
      Luna.bindRange(range, send.gain, { bindings, onError: report });   // drag = one undo step; double-click resets
      const sdb = row.querySelector('.sdb');
      const renderDb = () => { sdb.textContent = send.gain.display.value ?? ''; };
      renderDb(); bindings.on(send.gain.display, renderDb);
      const m = row.querySelector('.smute');
      const renderM = () => { m.classList.toggle('on', send.mute.on); row.classList.toggle('muted', send.mute.on); };
      renderM(); bindings.on(send.mute.real, renderM);
      m.onclick = () => send.mute.toggle().catch(report);
      const pre = row.querySelector('.spre');
      const renderP = () => pre.classList.toggle('on', send.preFader.on);
      renderP(); bindings.on(send.preFader.real, renderP);
      pre.onclick = () => send.preFader.toggle().catch(report);
      row.oncontextmenu = (e) => {
        e.preventDefault();
        openMenu(e, [
          { label: 'Change bus…', run: () => openBusPicker(row, ch, send) },
          { label: 'Remove', danger: true, run: () => send.unassign().then(() => say(`Removed send to ${to}`)).catch(report) },
        ]);
      };
      sendBox.append(row);
    }
    if (AddOnLogic.freeSend(ch)) {
      const add = document.createElement('button');
      add.className = 'addrow'; add.textContent = '+ Send';
      add.title = 'Send this channel to a bus (starts at -inf)';
      add.onclick = () => openBusPicker(add, ch);
      sendBox.append(add);
    }
  }

  // ---- Mix snapshots ---------------------------------------------------------------------------
  // Faders, mutes, solos, pans and send levels, saved under a name and put back with a click (one
  // undo step). Kept on this computer, per session.
  let snapState = null;   // { s, list: [{ name, at, mix }], current }
  function bindSnapshots(s) {
    snapState = { s, list: loadJson(setKey(s, 'snaps'), []), current: null };
    $('snaps').onclick = () => openSnapshots($('snaps'));
  }
  const saveSnaps = () => saveJson(setKey(snapState.s, 'snaps'), snapState.list);
  async function openSnapshots(anchor) {
    const { s } = snapState;
    const p = openPop(anchor, 'picker snaps');
    p.el.innerHTML = '<div class="pnone">Reading the mix…</div>';
    p.place();
    try { await AddOnLogic.loadForSnapshot(s); } catch (e) { p.close(); report(e); return; }
    if (pop !== p) return;
    const draw = () => {
      p.el.innerHTML = '<div class="snapnew"><input class="psearch" spellcheck="false" maxlength="40"><button class="snapsave">Save</button></div><div class="plist"></div>';
      const input = p.el.querySelector('input');
      input.placeholder = `Name, e.g. Mix ${snapState.list.length + 1}`;
      const save = () => {
        const name = input.value.trim() || `Mix ${snapState.list.length + 1}`;
        const at = Date.now();
        const existing = snapState.list.find((x) => x.name === name);
        if (existing) { existing.mix = AddOnLogic.captureMix(s); existing.at = at; } else snapState.list.push({ name, at, mix: AddOnLogic.captureMix(s) });
        snapState.current = name;
        saveSnaps();
        say(`Saved snapshot “${name}”`);
        draw();
      };
      p.el.querySelector('.snapsave').onclick = save;
      input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); save(); } };
      const list = p.el.querySelector('.plist');
      if (!snapState.list.length) list.innerHTML = '<div class="pnone">No snapshots yet. Type a name and Save to keep the mix as it is now.</div>';
      for (const snap of snapState.list) {
        const diff = AddOnLogic.mixDiff(s, snap.mix);
        const row = document.createElement('div');
        row.className = `snap${snap.name === snapState.current && diff === 0 ? ' current' : ''}`;
        row.innerHTML = '<button class="snapgo"><span class="pl"></span><span class="ps"></span></button><button class="snapup" title="Update: save the mix as it is now under this name">⟳</button><button class="snapdel" title="Delete">✕</button>';
        row.querySelector('.pl').textContent = snap.name;
        row.querySelector('.ps').textContent = diff === 0 ? 'as now' : `${diff} change${diff === 1 ? '' : 's'}`;
        row.querySelector('.snapgo').title = diff === 0 ? 'The mix is as this snapshot has it' : `Recall “${snap.name}” (${diff} values change; Cmd+Z undoes it)`;
        row.querySelector('.snapgo').onclick = async () => {
          try {
            const n = await AddOnLogic.recallMix(s, snap.mix, snap.name);
            snapState.current = snap.name;
            say(n ? `Recalled “${snap.name}”` : `“${snap.name}” is already the mix`);
            setTimeout(draw, 300);
          } catch (e) { report(e); }
        };
        row.querySelector('.snapup').onclick = () => { snap.mix = AddOnLogic.captureMix(s); snap.at = Date.now(); snapState.current = snap.name; saveSnaps(); say(`Updated “${snap.name}”`); draw(); };
        row.querySelector('.snapdel').onclick = () => { snapState.list = snapState.list.filter((x) => x !== snap); saveSnaps(); draw(); };
        list.append(row);
      }
      p.place();
      input.focus();
    };
    draw();
  }

  // ---- Pop-ups: right-click menus, the plugin browser and the bus list ---------------------------
  // One at a time, in the page (not inside a strip, which can be rebuilt under it). Esc, a click
  // outside or picking something closes it.
  let pop = null;
  function closePop() { pop?.close(); }
  function openPop(at, cls) {
    closePop();
    const el = document.createElement('div');
    el.className = `pop ${cls}`;
    document.body.append(el);
    const place = () => {
      const r = at instanceof Event ? { left: at.clientX, right: at.clientX, top: at.clientY, bottom: at.clientY } : at.getBoundingClientRect();
      const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      const left = Math.max(4, Math.min(r.left, vw - w - 4));
      const below = r.bottom + 2, above = r.top - h - 2;
      el.style.left = `${left}px`;
      el.style.top = `${below + h <= vh - 4 || above < 4 ? Math.max(4, Math.min(below, vh - h - 4)) : above}px`;
    };
    const onDown = (e) => { if (!el.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => {
      if (pop?.el !== el) return;
      pop = null;
      el.remove();
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', close);
    pop = { el, close, place };
    return pop;
  }

  function openColorMenu(at, ch) {
    const p = openPop(at, 'menu colors');
    const sel = session.context.selectionTracks.value ?? [];
    const many = sel.length > 1 && sel.includes(ch.id);
    const head = document.createElement('div');
    head.className = 'chead';
    head.textContent = many ? `Colour for ${sel.length} channels` : `Colour for ${ch.name.value ?? ''}`;
    const grid = document.createElement('div');
    grid.className = 'cgrid';
    for (const argb of AddOnLogic.PALETTE) {
      const b = document.createElement('button');
      b.className = `csw${(ch.color.value >>> 0) === (argb >>> 0) ? ' cur' : ''}`;
      b.style.background = AddOnLogic.cssColor(argb);
      b.title = AddOnLogic.cssColor(argb);
      b.onclick = () => { p.close(); AddOnLogic.setColor(session, ch, argb).then((n) => say(n > 1 ? `Coloured ${n} channels` : `Coloured ${ch.name.value ?? ''}`)).catch(report); };
      grid.append(b);
    }
    p.el.append(head, grid);
    p.place();
    grid.querySelector('.cur, button')?.focus();
  }

  function openGroupMenu(anchor, ch) {
    const counts = AddOnLogic.groupCounts(session, groups);
    const p = openPop(anchor, 'menu groups');
    const cur = groups[ch.id] ?? 0;
    const add = (g) => {
      const b = document.createElement('button');
      b.className = `gitem${g === cur ? ' cur' : ''}`;
      b.innerHTML = '<i></i><span class="gl"></span><span class="gn"></span>';
      if (g) b.firstChild.style.background = AddOnLogic.GROUP_COLORS[g - 1];
      b.querySelector('.gl').textContent = g ? `Group ${g}` : 'No group';
      b.querySelector('.gn').textContent = g && counts[g] ? String(counts[g]) : '';
      b.onclick = () => { p.close(); onGroupPick(ch, g); };
      p.el.append(b);
    };
    for (let g = 1; g <= 8; g++) add(g);
    add(0);
    p.place();
    p.el.querySelector('.cur, button')?.focus();
  }

  function openMenu(e, items) {
    const p = openPop(e, 'menu');
    for (const it of items) {
      const b = document.createElement('button');
      b.textContent = it.label;
      if (it.danger) b.className = 'danger';
      b.onclick = () => { p.close(); it.run(); };
      p.el.append(b);
    }
    p.place();
    p.el.querySelector('button')?.focus();
  }

  /**
   * A searchable list: type to narrow, arrows to move, Enter or a click to pick. `groups` is
   * [{ title, rows }]; each row { label, sub, value }. `extra` adds a row at the end.
   */
  function pickList(p, { placeholder, groups, onPick, empty = 'Nothing found' }) {
    p.el.innerHTML = '<input class="psearch" type="search" spellcheck="false"><div class="plist"></div>';
    const input = p.el.querySelector('input');
    const list = p.el.querySelector('.plist');
    input.placeholder = placeholder;
    let rows = [];
    let active = 0;
    const mark = () => rows.forEach((b, i) => b.classList.toggle('active', i === active));
    const draw = () => {
      list.replaceChildren(); rows = []; active = 0;
      for (const g of groups(input.value)) {
        if (!g.rows.length) continue;
        if (g.title) { const h = document.createElement('div'); h.className = 'pgroup'; h.textContent = g.title; list.append(h); }
        for (const r of g.rows) {
          const b = document.createElement('button');
          b.className = 'pitem';
          b.innerHTML = '<span class="pl"></span><span class="ps"></span>';
          b.firstChild.textContent = r.label;
          b.lastChild.textContent = r.sub ?? '';
          const i = rows.length;
          b.onmouseenter = () => { active = i; mark(); };
          b.onclick = () => { if (!r.keepOpen) p.close(); onPick(r.value); };
          rows.push(b); list.append(b);
        }
      }
      if (!rows.length) { const n = document.createElement('div'); n.className = 'pnone'; n.textContent = empty; list.append(n); }
      mark();
    };
    input.oninput = draw;
    input.onkeydown = (e) => {
      e.stopPropagation();   // typing here is not a shortcut
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!rows.length) return;
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
        mark(); rows[active].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') { e.preventDefault(); rows[active]?.click(); }
    };
    draw();
    p.place();
    input.focus();
    return { redraw: draw, input };
  }

  // Plugin browser: the plugins LUNA would offer in that slot, by category; type to search.
  const pluginCache = new Map();   // `${channel}:${slot}` -> rows, kept for a minute
  async function openPluginPicker(anchor, ch, slot, replacing = null) {
    const p = openPop(anchor, 'picker');
    p.el.innerHTML = '<div class="pnone">Loading plugins…</div>';
    p.place();
    const key = `${ch.id}:${slot.id}`;
    let rows = pluginCache.get(key)?.at > Date.now() - 60000 ? pluginCache.get(key).rows : null;
    if (!rows) {
      try { rows = await AddOnLogic.pluginChoices(luna, slot); } catch (e) { p.close(); report(e); return; }
      pluginCache.set(key, { rows, at: Date.now() });
    }
    if (pop !== p) return;   // closed while loading
    const chName = ch.name.value ?? '';
    pickList(p, {
      placeholder: replacing ? `Replace ${replacing} with…` : `Plugin for ${chName}…`,
      empty: 'No plugin matches',
      groups: (text) => AddOnLogic.groupPlugins(rows, text).map((g) => ({ title: g.title, rows: g.rows.map((r) => ({ label: r.name, sub: r.manufacturer, value: r })) })),
      onPick: async (r) => {
        say(`Loading ${r.name} on ${chName}…`);
        try { await AddOnLogic.addPlugin(ch, r.pluginId, slot); say(`${r.name} on ${chName}`); } catch (e) { report(e); }
      },
    });
  }

  // Bus list for a new send (or to move one): every aux bus, plus "New bus…" to make one.
  function openBusPicker(anchor, ch, send = null) {
    const s = session;
    const p = openPop(anchor, 'picker');
    const chName = ch.name.value ?? '';
    const NEW = {};
    let naming = false;   // after "New bus…" with nothing typed: the box asks for the name
    const list = pickList(p, {
      placeholder: send ? 'Move send to…' : `Send ${chName} to…`,
      empty: 'No bus matches',
      groups: (text) => {
        if (naming) return [{ title: null, rows: [{ label: text.trim() ? `Create bus “${text.trim()}”` : 'Type the name, then Enter', sub: '', value: NEW, keepOpen: !text.trim() }] }];
        const t = text.trim().toLowerCase();
        const buses = AddOnLogic.sendTargets(s, ch).filter((b) => (b.name.value ?? '').toLowerCase().includes(t));
        const make = { label: text.trim() ? `New bus “${text.trim()}”` : 'New bus…', sub: '', value: NEW, keepOpen: !text.trim() };
        return [{ title: null, rows: [...buses.map((b) => ({ label: b.name.value ?? b.id, sub: '', value: b })), make] }];
      },
      onPick: async (b) => {
        let target = b;
        if (b === NEW) {
          const name = list.input.value.trim();
          if (!name) { naming = true; list.input.placeholder = 'Name of the new bus'; list.redraw(); list.input.focus(); return; }
          p.close();
          target = { newName: name };
        }
        try {
          if (send) {
            const bus = target.newName !== undefined ? await s.newBus({ name: target.newName }) : target;
            await send.retarget(bus.id, 'Compact Mixer: change send');
            say(`${chName} now sends to ${bus.name.value ?? ''}`);
          } else {
            const { bus } = await AddOnLogic.addSend(s, ch, target);
            say(`${chName} sends to ${bus.name.value ?? ''} (at -inf: raise it with its fader)`);
          }
        } catch (e) { report(e); }
      },
    });
  }

  // Pan: only on wide strips. One slider for mono, two for stereo. Drag = one undo step,
  // double-click centres.
  function widePan(ch, el, bindings) {
    const pans = ch.main.pans ?? [];
    const panBox = el.querySelector('.pans');
    const panLabel = el.querySelector('.panlabel');
    if (pans.length === 0) { el.querySelector('.pansec').remove(); return; }
    const renderPan = () => { panLabel.textContent = pans.map((c) => c.display.value ?? '').join(' '); };
    for (const c of pans) {
      const r = document.createElement('input');
      r.type = 'range'; r.className = 'pan'; r.min = '0'; r.max = '1000'; r.step = '1';
      Luna.bindRange(r, c, { bindings, onError: report });
      bindings.on(c.display, renderPan);
      panBox.append(r);
    }
    renderPan();
  }

  // ---- EQ view: the curve, and points to drag that write the plugin's own parameters ----------
  const EQ_FREQS = AddOnLogic.logFreqs(120);

  /** The loaded plugins on `ch` that look like EQs or have band parameters we can read. */
  // The EQs whose curve can be drawn; with `all`, also EQs whose parameters say nothing readable
  // (those show as knobs instead, with no message about it).
  function eqSlotsOf(ch, { all = false } = {}) {
    const found = loadedSlots(ch).filter((sl) => sl.id !== 'tape').filter((sl) => {
      if ((eqMaps[sl.pluginId.value] ?? []).length > 0 || bandsOf(sl).length > 0 || AddOnLogic.eqReadable(sl.params ?? [])) return true;
      if (!all) return false;
      const p = plugin(sl.pluginId.value);
      const text = [...(p?.categories ?? []), p?.name.value, sl.pluginName.value, sl.pluginId.value].filter(Boolean).join(' ');
      return AddOnLogic.EQ_RE.test(text);
    });
    return AddOnLogic.dedupeSlots(found, pluginName);
  }

  function drawEq(ch, el, bindings) {
    const box = el.querySelector('.eq');
    const label = el.querySelector('.eqname');
    const eqSlots = eqSlotsOf(ch);
    if (eqSlots.length === 0) { box.innerHTML = eqSlotsOf(ch, { all: true }).length ? '' : '<div class="none">No EQ</div>'; return; }
    const big = document.createElement('button');
    big.className = 'eqbig'; big.textContent = '⤢'; big.title = 'Open the EQ large';
    big.onclick = () => openEqLarge(ch);
    el.querySelector('.eqsec .h').append(big);
    eqView(box, ch, eqSlots, bindings, { range: 12, label });
  }

  /**
   * Draw the summed curve of `eqSlots` into `box`, read from the plugins' band parameters. Just
   * the curve: view only, it follows the plugin and does not write to it.
   */
  function eqView(box, ch, eqSlots, bindings, { range, label, readout }) {
    box.innerHTML = `<div class="eqarea"><svg preserveAspectRatio="none" viewBox="0 0 1000 1000"></svg></div><div class="eqnote"></div>`;
    const svg = box.querySelector('svg');
    const note = box.querySelector('.eqnote');
    const X = (f) => AddOnLogic.eqX(f) * 1000;
    const Y = (d) => AddOnLogic.eqY(d, range) * 1000;
    const gridDb = range > 12 ? [-12, -6, 6, 12] : [-6, 6];
    svg.innerHTML = [50, 100, 200, 500, 1000, 2000, 5000, 10000].map((f) => `<line x1="${X(f)}" x2="${X(f)}" y1="0" y2="1000" class="g${[100, 1000, 10000].includes(f) ? ' g2' : ''}"/>`).join('')
      + gridDb.map((d) => `<line x1="0" x2="1000" y1="${Y(d)}" y2="${Y(d)}" class="g"/>`).join('')
      + `<line x1="0" x2="1000" y1="${Y(0)}" y2="${Y(0)}" class="z"/><g class="washes"></g><path class="fill"/><path class="curve"/>`;
    const washes = svg.querySelector('.washes');
    const fill = svg.querySelector('.fill');
    const curve = svg.querySelector('.curve');
    let queued = false;

    const redraw = () => {
      queued = false;
      const active = eqSlots.filter((sl) => isIn(sl));
      const perSlot = active.map((sl) => ({ sl, bands: bandsAll(sl) }));
      const all = perSlot.flatMap(({ sl, bands }) => bands.map((b) => ({ b, sl }))).sort((x, y) => x.b.freq - y.b.freq);
      all.forEach((row, i) => { row.color = BAND_COLORS[i % BAND_COLORS.length]; });
      const rows = all.filter((r) => !r.b.off);
      // Each reading teaches the scale of plug-ins that only take a 0..1 position.
      for (const { b } of rows) for (const c of [b.refs?.freq, b.refs?.q, ...(b.refs?.gains ?? []).map((g) => g.p)]) if (c) AddOnLogic.learn(c);
      // An EQ switched off inside its plugin ("EQ On" = Off) adds nothing: its points stay, greyed.
      const offSlots = new Set(active.filter((sl) => AddOnLogic.eqDisabled(sl.params ?? [])));
      const resp = AddOnLogic.eqResponse(rows.filter((r) => !offSlots.has(r.sl)).map((r) => r.b), EQ_FREQS);
      const pts = EQ_FREQS.map((f, i) => `${X(f).toFixed(1)},${Y(resp[i]).toFixed(1)}`);
      curve.setAttribute('d', `M${pts.join('L')}`);
      // Each band's own curve, washed in its colour behind the sum.
      washes.replaceChildren(...(offSlots.size === active.length && active.length ? [] : rows.filter((r) => !offSlots.has(r.sl)).map(({ b, color }) => {
        const one = AddOnLogic.eqResponse([b], EQ_FREQS);
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('class', 'band'); path.setAttribute('fill', color); path.setAttribute('stroke', color);
        path.setAttribute('d', `M0,${Y(0)}L${EQ_FREQS.map((f, i) => `${X(f).toFixed(1)},${Y(one[i]).toFixed(1)}`).join('L')}L1000,${Y(0)}Z`);
        return path;
      })));
      fill.setAttribute('d', `M0,${Y(0)}L${pts.join('L')}L1000,${Y(0)}Z`);
      box.classList.toggle('off', active.length === 0);
      if (label) label.textContent = active.map((sl) => pluginName(sl.pluginId.value) ?? sl.pluginName.value ?? '').filter(Boolean).join(' + ') || 'bypassed';
      note.textContent = offSlots.size ? `EQ off in the plugin: ${[...offSlots].map((sl) => pluginName(sl.pluginId.value) ?? '').join(', ')}` : (rows.length ? '' : 'No band in use');
      box.classList.toggle('eqoff', offSlots.size > 0 && offSlots.size === active.length);
      if (readout) readout(rows);
      placePoints(all);
    };
    // Points: drag to move a band (frequency and gain), wheel for Q, double-click resets its gain.
    // They write the plugin's own parameters, one undo step per drag.
    const nodes = document.createElement('div'); nodes.className = 'nodes';
    box.querySelector('.eqarea').append(nodes);
    // Scales: dB down the left, Hz along the bottom (shown in the panel and the large EQ).
    const axis = document.createElement('div'); axis.className = 'axis';
    axis.innerHTML = [range, ...gridDb.filter((d) => Math.abs(d) < range), 0, -range].filter((d, i, a) => a.indexOf(d) === i)
      .map((d) => `<span class="ady" style="top:${(AddOnLogic.eqY(d, range) * 100).toFixed(2)}%">${d > 0 ? '+' : ''}${d}</span>`).join('')
      + [50, 100, 200, 500, 1000, 2000, 5000, 10000].map((f) => `<span class="ahz" style="left:${(AddOnLogic.eqX(f) * 100).toFixed(2)}%">${f >= 1000 ? `${f / 1000}k` : f}</span>`).join('');
    box.querySelector('.eqarea').prepend(axis);
    let dragging = null;
    const placePoints = (rows) => {
      if (dragging) return;
      nodes.replaceChildren(...rows.map(({ b, sl, color }) => {
        const pt = document.createElement('div');
        pt.style.setProperty('--bc', color ?? '#7fc4ff');
        const lab = document.createElement('span'); lab.className = 'ptl'; lab.textContent = shortHz(b.freq); pt.append(lab);
        const canGain = b.refs?.gains?.some((g) => typeof g.p.real.value === 'number');
        const canFreq = b.refs?.freq && typeof b.refs.freq.real.value === 'number';
        pt.className = `pt ${b.type}${canGain ? '' : ' nogain'}${canFreq || canGain ? '' : ' fixed'}${b.off ? ' bandoff' : ''}`;
        pt.style.left = `${(AddOnLogic.eqX(b.freq) * 100).toFixed(2)}%`;
        pt.style.top = `${(AddOnLogic.eqY(b.type.endsWith('pf') ? 0 : b.gain, range) * 100).toFixed(2)}%`;
        pt.title = `${pluginName(sl.pluginId.value) ?? ''}: ${b.type} ${formatHz(b.freq)}${b.type.endsWith('pf') ? '' : ` ${AddOnLogic.formatDb(b.gain)} dB`}${b.type === 'bell' ? ` Q ${b.q.toFixed(2)}` : ''} — drag; wheel: Q; double-click: 0 dB`;
        if ((canFreq || canGain) && !b.off) bindPoint(pt, b);
        pt.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); bandMenu(e, b); });
        if (b.off) pt.addEventListener('click', (e) => { e.stopPropagation(); bandMenu(e, b); });
        return pt;
      }));
    };
    // Right-click a point (or click a hollow one): its type and on/off, as the plugin offers them,
    // and its gain back to 0 dB.
    const stepTo = (p, i) => { const v = p.realValues?.value?.[i]; if (v !== undefined) { p.begin?.(); p.real.set(v).catch(report).finally(() => p.end?.()); } };
    const bandMenu = (e, b) => {
      const items = [];
      const sh = b.refs.shape;
      const boolish = (vals) => vals.length === 2 && vals.every((v) => /^(false|true|0|1|off|on|out|in)$/i.test(String(v).trim()));
      if (sh?.discrete?.value && (sh.displayValues?.value ?? []).length && !boolish(sh.displayValues.value)) {
        sh.displayValues.value.forEach((label, i) => items.push({ label: `${label === sh.display.value ? '✓ ' : ''}${label}`, run: () => stepTo(sh, i) }));
      }
      const oo = b.refs.onoff?.p;
      const ooVals = oo?.displayValues?.value ?? [];
      if (oo?.discrete?.value && ooVals.length > 2) {
        ooVals.forEach((label, i) => items.push({ label: `${label === oo.display.value ? '✓ ' : ''}${oo.name.value}: ${label}`, run: () => stepTo(oo, i) }));
      } else if (oo && oo.discrete?.value && ooVals.length === 2) {
        items.push({ label: b.off ? 'Turn this band on' : 'Turn this band off', run: () => { const on = ooVals.findIndex((v) => /^(true|1|on|in)$/i.test(String(v).trim())); const idx = on < 0 ? 1 : on; stepTo(oo, b.off ? idx : 1 - idx); } });
      } else if (oo && typeof oo.real.value === 'boolean') {
        items.push({ label: b.off ? 'Turn this band on' : 'Turn this band off', run: () => oo.toggle().catch(report) });
      }
      if (b.refs.gains.length && !b.off) items.push({ label: 'Gain to 0 dB', run: () => { for (const g of b.refs.gains) g.p.resetToDefault?.().catch?.(() => undefined); } });
      if (!items.length) items.push({ label: 'Nothing to change on this band', run: () => {} });
      openMenu(e, items);
    };
    const ctrlsOf = (b) => [b.refs.freq, b.refs.q, ...b.refs.gains.map((g) => g.p)].filter(Boolean);
    const writeGain = (b, db) => {
      const gs = b.refs.gains.filter((g) => typeof g.p.real.value === 'number');
      const up = gs.find((g) => g.sign > 0), down = gs.find((g) => g.sign < 0);
      const put = (p, v) => { AddOnLogic.writeNumber(p, v, 'gain').catch(() => undefined); };
      if (up && down) { if (db >= 0) { put(up.p, db); put(down.p, 0); } else { put(down.p, -db); put(up.p, 0); } }
      else if (up) put(up.p, db);
      else if (down) put(down.p, Math.max(0, -db));
    };
    const bindPoint = (pt, b) => {
      pt.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        try { pt.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ } pt.classList.add("drag");
        dragging = b; for (const c of ctrlsOf(b)) c.begin();
        let frame = 0, last = null;
        const area = box.querySelector('.eqarea').getBoundingClientRect();
        const move = (ev) => {
          const x = Math.max(0, Math.min(1, (ev.clientX - area.left) / area.width)), y = Math.max(0, Math.min(1, (ev.clientY - area.top) / area.height));
          pt.style.left = `${x * 100}%`; if (!b.type.endsWith('pf')) pt.style.top = `${y * 100}%`;
          last = { f: 20 * 1000 ** x, db: ((0.5 - y) / 0.46) * range };
          if (!frame) frame = requestAnimationFrame(() => {
            frame = 0;
            if (b.refs.freq) AddOnLogic.writeNumber(b.refs.freq, last.f, 'freq').catch(() => undefined);
            if (!b.type.endsWith('pf')) writeGain(b, Math.round(last.db * 10) / 10);
          });
        };
        const up = () => {
          pt.removeEventListener('pointermove', move); pt.removeEventListener('pointerup', up); pt.removeEventListener('pointercancel', up);
          pt.classList.remove('drag'); for (const c of ctrlsOf(b)) c.end(); dragging = null; schedule();
        };
        pt.addEventListener('pointermove', move); pt.addEventListener('pointerup', up); pt.addEventListener('pointercancel', up);
      });
      pt.addEventListener('wheel', (e) => {
        const q = b.refs.q; if (!q || typeof q.real.value !== 'number') return;
        e.preventDefault();
        const cur = AddOnLogic.paramNumber(q) ?? b.q;
        AddOnLogic.writeNumber(q, cur * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 'q').catch(() => undefined);
      }, { passive: false });
      pt.addEventListener('dblclick', () => { for (const g of b.refs.gains) g.p.resetToDefault().catch(() => undefined); });
    };
    const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(redraw); } };
    // Follow only the parameters the curve is drawn from (frequency, gain, Q, shape), not every
    // parameter of the plugin.
    for (const sl of eqSlots) {
      bindings.on(sl.in, schedule);
      const mapped = new Set((eqMaps[sl.pluginId.value] ?? []).flatMap((m) => [m.freq, m.gain, m.q]).filter(Boolean));
      for (const bd of bandsOf(sl)) for (const g of bd.refs?.gains ?? []) mapped.add(g.p.id);
      for (const p of sl.params) if (mapped.has(p.id) || AddOnLogic.eqParams([p]).length || /^eq\b/.test(AddOnLogic.eqText(p))) { bindings.on(p.real, schedule); bindings.on(p.display, schedule); }
    }
    redraw();
  }

  const formatHz = (f) => (f >= 1000 ? `${(Math.round(f / 10) / 100).toString()} kHz` : `${Math.round(f)} Hz`);

  // The bands as chips under a curve, one line each in its point's colour: frequency, gain, Q.
  // Click a value to type a new one (2k, 2.5 kHz, -3, 0.7); Enter writes it, Esc leaves it.
  const shortHz = (f) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10000 ? 1 : 2)}k` : `${Math.round(f)}`);
  const TYPE_SHORT = { bell: 'Bell', lowshelf: 'LoShelf', highshelf: 'HiShelf', hpf: 'LoCut', lpf: 'HiCut' };
  const TYPE_NAMES = { bell: 'Bell', lowshelf: 'Low shelf', highshelf: 'High shelf', hpf: 'Low cut', lpf: 'High cut' };
  function bandChips(el, rows) {
    if (el.querySelector('input')) return;
    el.style.setProperty('--n', String(rows.length > 8 ? Math.ceil(rows.length / 2) : Math.max(1, rows.length)));   // someone is typing: do not redraw under them
    const parseHz = (t) => { const m = String(t).replace(',', '.').match(/(-?\d+(?:\.\d+)?)\s*(k)?/i); return m ? parseFloat(m[1]) * (m[2] ? 1000 : 1) : NaN; };
    const num = (t) => parseFloat(String(t).replace(',', '.').replace(/[^\d.+-]/g, ''));
    el.replaceChildren(...rows.map(({ b, color }) => {
      const d = document.createElement('div'); d.className = 'chip'; d.style.setProperty('--bc', color ?? '#7fc4ff');
      d.title = `${TYPE_NAMES[b.type] ?? b.type}: click a value to type it`;
      // Two short lines: the frequency (in colour, editable) and the type; then gain and Q.
      const top = document.createElement('div'); top.className = 'ctop';
      const typ = document.createElement('span'); typ.className = 'ctype'; typ.textContent = TYPE_SHORT[b.type] ?? b.type;
      const vals = document.createElement('div'); vals.className = 'cvals';
      d.append(top, vals);
      const cut = b.type.endsWith('pf');
      const field = (text, ref, onSet, can) => {
        const v = document.createElement('span'); v.className = `cv${can ? '' : ' na'}`; v.textContent = text;
        if (can) v.onclick = (e) => {
          e.stopPropagation();
          const inp = document.createElement('input'); inp.value = text.replace(/^Q\s*/, '').replace(/ dB$/, '').replace('−', '-');
          v.replaceWith(inp); inp.focus(); inp.select();
          let done = false;
          const finish = (write) => {
            if (done) return; done = true;
            if (write) { ref?.begin?.(); Promise.resolve(onSet(inp.value)).catch(report).finally(() => ref?.end?.()); }
            inp.replaceWith(v);
          };
          inp.onkeydown = (k) => { if (k.key === 'Enter') { k.preventDefault(); finish(true); } else if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); finish(false); } };
          inp.onblur = () => finish(true);
        };
        return v;
      };
      const fRef = b.refs?.freq;
      top.append(field(shortHz(b.freq), fRef, (t) => { const f = parseHz(t); if (f > 10 && f < 30000) return AddOnLogic.writeNumber(fRef, f, 'freq'); }, !!fRef && typeof fRef.real.value === 'number'));
      if (!cut) {
        const g = (b.refs?.gains ?? []).filter((x) => typeof x.p.real.value === 'number');
        vals.append(field(`${AddOnLogic.formatDb(b.gain)}`, g[0]?.p, (t) => {
          const db = num(t); if (!Number.isFinite(db)) return;
          const up = g.find((x) => x.sign > 0), down = g.find((x) => x.sign < 0);
          if (up && down) return Promise.all(db >= 0 ? [AddOnLogic.writeNumber(up.p, db, 'gain'), AddOnLogic.writeNumber(down.p, 0, 'gain')] : [AddOnLogic.writeNumber(down.p, -db, 'gain'), AddOnLogic.writeNumber(up.p, 0, 'gain')]);
          if (up) return AddOnLogic.writeNumber(up.p, db, 'gain');
          if (down) return AddOnLogic.writeNumber(down.p, Math.max(0, -db), 'gain');
        }, g.length > 0));
      }
      top.append(typ);
      if (b.type === 'bell') {
        const qRef = b.refs?.q;
        vals.append(field(`Q${+b.q.toFixed(b.q < 10 ? 2 : 1)}`, qRef, (t) => { const q = num(t); if (q > 0.05 && q < 40) return AddOnLogic.writeNumber(qRef, q, 'q'); }, !!qRef && typeof qRef.real.value === 'number'));
      }
      return d;
    }));
  }

  // The EQ, large, over the mixer. Esc or a click outside closes it.
  let eqLarge = null;
  function openEqLarge(ch) {
    eqLarge?.close();
    const eqSlots = eqSlotsOf(ch);
    const b = new Luna.Bindings();
    const ov = document.createElement('div');
    ov.className = 'eqoverlay';
    ov.innerHTML = `<div class="eqpanel"><div class="eqtop"><span class="t"></span><span class="eqname"></span><button class="x" title="Close (Esc)">✕</button></div><div class="eq large"></div><div class="bands"></div><div class="hint">Drag a point to move its band, wheel for its width (Q), double-click for 0 dB.</div></div>`;
    ov.querySelector('.t').textContent = ch.name.value ?? ch.id;
    const bandsEl = ov.querySelector('.bands');
    const readout = (rows) => bandChips(bandsEl, rows);
    eqView(ov.querySelector('.eq'), ch, eqSlots, b, { range: 18, label: ov.querySelector('.eqname'), readout });
    const close = () => { b.dispose(); ov.remove(); window.removeEventListener('keydown', onKey, true); eqLarge = null; };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener('keydown', onKey, true);
    ov.addEventListener('pointerdown', (e) => { if (e.target === ov) close(); });
    ov.querySelector('.x').onclick = close;
    document.body.append(ov);
    eqLarge = { close, id: ch.id };
  }

  // ---- Right panel: the selected channel ----------------------------------------------------
  // Head, an EQ curve you can drag, inserts as tiles, sends and pan as knobs, and the knobs you
  // chose for each plugin. Band maps and chosen knobs are kept per plugin on this computer.
  const eqMaps = loadJson(`${STORE_KEY}.eqmaps`, {});      // pluginId -> [{ type, freq, gain, q }]
  const knobSets = loadJson(`${STORE_KEY}.knobs`, {});      // pluginId -> [paramId]
  const BAND_COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#9775fa', '#f783ac'];
  const bandsAll = (sl) => { const m = eqMaps[sl.pluginId.value]; return m?.length ? AddOnLogic.eqBandsFromMap(sl.params, m) : AddOnLogic.eqBands(sl.params, `${pluginName(sl.pluginId.value) ?? ''} ${sl.pluginName.value ?? ''} ${sl.pluginId.value ?? ''}`, { includeOff: true }); };
  const bandsOf = (sl) => { const m = eqMaps[sl.pluginId.value]; return m?.length ? AddOnLogic.eqBandsFromMap(sl.params, m) : AddOnLogic.eqBands(sl.params, `${pluginName(sl.pluginId.value) ?? ''} ${sl.pluginName.value ?? ''} ${sl.pluginId.value ?? ''}`); };
  const modelOf = (sl) => { const p = plugin(sl.pluginId.value); return AddOnLogic.compModel(sl.params ?? [], { categories: p?.categories ?? [], name: `${p?.name.value ?? ''} ${sl.pluginName.value ?? ''}` }); };

  // Gain reduction, estimated from the channel's meter (fader taken out) through the
  // compressor's settings: a bar from 0 to -20 dB with a held peak, and a dot riding the curve.
  function grMeter(box, ch, sl, bindings, curveBox) {
    const bar = box.querySelector('.grv'), pk = box.querySelector('.grp'), num = box.querySelector('.grn');
    let shown = 0, peak = 0, peakAt = 0, last = performance.now();
    const ride = curveBox ? Object.assign(document.createElement('i'), { className: 'ride' }) : null;
    if (ride) curveBox.append(ride);
    const tick = () => {
      const now = performance.now(), dt = Math.min(0.2, (now - last) / 1000); last = now;
      const model = modelOf(sl);
      const fader = typeof ch.gain.real.value === 'number' ? ch.gain.real.value : 0;
      const post = AddOnLogic.levelDb(ch.meter.max) - fader;
      const compOff = AddOnLogic.compDisabled(sl.params ?? []);
      box.classList.toggle('off', compOff);
      box.title = compOff ? 'The compressor is switched off inside the plugin' : box.dataset.tip ?? box.title;
      const gr = !isIn(sl) || compOff ? 0 : Math.min(40, AddOnLogic.estimateGR(post, model));
      shown = gr > shown ? gr : Math.max(gr, shown - 25 * dt);          // fast in, ~25 dB/s back
      if (shown >= peak || now - peakAt > 1500) { peak = shown; peakAt = now; }
      const pos = (db) => `${Math.min(100, (db / 20) * 100).toFixed(1)}%`;
      bar.style.width = pos(shown); pk.style.right = pos(peak);
      num.textContent = shown > 0.05 ? `-${shown.toFixed(1)}` : '0.0';
      if (ride && model?.kind === 'curve') {
        const x = post + gr, y = AddOnLogic.compOut(x, model);
        const on = Number.isFinite(x) && x > -60;
        ride.hidden = !on;
        if (on) { ride.style.left = `${((Math.min(0, x) + 60) / 60) * 100}%`; ride.style.top = `${(1 - (Math.max(-60, Math.min(0, y)) + 60) / 60) * 100}%`; }
      }
    };
    bindings.add(ch.meter.onChange(tick));
    const idle = setInterval(tick, 100);   // let it fall back when the meter goes quiet
    bindings.add(() => clearInterval(idle));
    tick();
  }

  // A compressor's static curve, -60..0 dB in and out, from its parameters.
  function compView(box, read, sl, bindings) {
    const W = 300, H = 150, LO = -60, HI = 0;
    const X = (db) => ((db - LO) / (HI - LO)) * W, Y = (db) => H - ((db - LO) / (HI - LO)) * H;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('preserveAspectRatio', 'none');
    const dot = document.createElement('i'); dot.className = 'dpt';
    box.replaceChildren(svg, dot);
    const draw = () => {
      const c = AddOnLogic.compressor(sl.params ?? []);
      if (!c) { svg.innerHTML = ''; read.textContent = ''; dot.hidden = true; return; }
      dot.hidden = false;
      let grid = '';
      for (let d = -48; d < 0; d += 12) grid += `<line class="g" x1="${X(d)}" y1="0" x2="${X(d)}" y2="${H}"/><line class="g" x1="0" y1="${Y(d)}" x2="${W}" y2="${Y(d)}"/>`;
      let path = '';
      for (let i = 0; i <= 120; i++) { const x = LO + ((HI - LO) * i) / 120, y = Math.max(LO, Math.min(HI + 12, AddOnLogic.compOut(x, c))); path += `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(y).toFixed(1)}`; }
      const tx = Math.max(LO, Math.min(HI, c.threshold)), ty = AddOnLogic.compOut(tx, c);
      svg.innerHTML = `${grid}<line class="unity" x1="0" y1="${H}" x2="${W}" y2="0"/><rect class="knee" x="${X(tx - c.knee / 2)}" y="0" width="${Math.max(0, X(tx + c.knee / 2) - X(tx - c.knee / 2))}" height="${H}"/><line class="th" x1="${X(tx)}" y1="0" x2="${X(tx)}" y2="${H}"/><path class="curve" d="${path}"/>`;
      dot.style.left = `${(X(tx) / W) * 100}%`; dot.style.top = `${(Y(Math.max(LO, Math.min(HI, ty))) / H) * 100}%`;
      const rr = c.ratio === Infinity ? '∞:1' : `${+c.ratio.toFixed(1)}:1`;
      read.textContent = `${+c.threshold.toFixed(1)} dB · ${rr}${c.knee ? ` · knee ${+c.knee.toFixed(0)} dB` : ''}`;
      const at0 = AddOnLogic.compOut(0, c) - c.makeup;
      read.title = `A 0 dB peak comes out at ${at0.toFixed(1)} dB (${(at0).toFixed(1)} dB of reduction) before make-up`;
    };
    draw();
    const c0 = AddOnLogic.compressor(sl.params ?? []);
    for (const p of [c0?.refs.threshold, c0?.refs.ratio, ...(sl.params ?? []).filter((x) => /knee|make.?up/i.test(String(x.name.value ?? '')))]) if (p) { bindings.on(p.real, draw); bindings.on(p.display, draw); }
    // Drag sideways: threshold. Wheel: ratio.
    let drag = null;
    svg.addEventListener('pointerdown', (e) => {
      const c = AddOnLogic.compressor(sl.params ?? []); if (!c) return;
      e.preventDefault(); svg.setPointerCapture(e.pointerId);
      drag = c.refs.threshold; drag.begin?.();
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const r = svg.getBoundingClientRect(), db = LO + ((e.clientX - r.left) / r.width) * (HI - LO);
      AddOnLogic.writeNumber(drag, Math.round(Math.max(LO, Math.min(HI, db)) * 10) / 10, 'gain').catch(() => undefined);
    });
    const stop = () => { if (drag) { drag.end?.(); drag = null; } };
    svg.addEventListener('pointerup', stop); svg.addEventListener('pointercancel', stop);
    svg.addEventListener('wheel', (e) => {
      const c = AddOnLogic.compressor(sl.params ?? []); if (!c || c.ratio === Infinity) return;
      e.preventDefault();
      AddOnLogic.writeNumber(c.refs.ratio, Math.max(1, c.ratio * (e.deltaY < 0 ? 1.15 : 1 / 1.15)), 'q').catch(() => undefined);
    }, { passive: false });
    svg.addEventListener('dblclick', () => { const c = AddOnLogic.compressor(sl.params ?? []); c?.refs.threshold.resetToDefault?.().catch?.(() => undefined); });
  }

  // Whether a plugin's controls show below the inserts, per channel and slot (on unless hidden).
  const hiddenControls = loadJson(`${STORE_KEY}.hidectl`, {});
  const showsControls = (ch, sl) => !hiddenControls[`${ch.id}/${sl.id}`];
  const setShowsControls = (ch, sl, on) => { const k = `${ch.id}/${sl.id}`; if (on) delete hiddenControls[k]; else hiddenControls[k] = true; saveJson(`${STORE_KEY}.hidectl`, hiddenControls); };
  // A plugin just loaded may not have published its parameters yet: ask again a few times.
  const waiting = new WeakSet();
  const waitForParams = (sl) => {
    if (waiting.has(sl)) return; waiting.add(sl);
    let n = 0;
    const again = () => sl.controls.load().catch(() => undefined).then(() => {
      if ((sl.params ?? []).length) { waiting.delete(sl); rerender(); } else if (++n < 6) setTimeout(again, 700 * n); else waiting.delete(sl);
    });
    setTimeout(again, 400);
  };

  // Whether an insert is processing. The plugin's own bypass control says it best: its display
  // ("In", "Active", "Bypassed"...) as the plugin formats it, then its value with LUNA's polarity,
  // then the SDK's reading. A powered-off plugin is not processing either.
  const bypassCtl = (sl) => { const n = sl.bypassControl?.value; return n ? (sl.params ?? []).find((c) => c.id === n || c.name?.value === n) : undefined; };
  const isIn = (sl) => {
    if (sl.pluginPower?.value === false) return false;
    const c = bypassCtl(sl);
    if (c) {
      const d = String(c.display?.value ?? '').trim().toLowerCase();
      if (/^(in|on|active|enabled?|engaged)$/.test(d)) return true;
      if (/^(out|off|bypass(ed)?|disabled?|inactive)$/.test(d)) return false;
      const v = c.real?.value ?? c.value?.value;
      if (v !== undefined && v !== null) {
        const nonzero = typeof v === 'boolean' ? v : Number(v) !== 0;
        return sl.bypassControlActiveLow?.value ? nonzero : !nonzero;
      }
    }
    return sl.in.value !== false;
  };
  const bindIn = (bindings, sl, fn) => {
    bindings.on(sl.in, fn);
    if (sl.pluginPower) bindings.on(sl.pluginPower, fn);
    const c = bypassCtl(sl); if (c) { bindings.on(c.real, fn); bindings.on(c.display, fn); }
  };
  // setBypassed (SDK 3.1.3) also bypasses plugins with no IN/OUT (Apple AUs) by their power; setIn rejects there.
  const toggleIn = (sl) => (sl.setBypassed ? sl.setBypassed(isIn(sl)) : sl.setIn(!isIn(sl)));

  // What a plugin is, in a word, for the second line of its tile (the LED says on or bypassed).
  const KIND_LABEL = { eq: 'EQ', comp: 'Comp', reverb: 'Reverb', delay: 'Delay', sat: 'Drive', mod: 'Mod', other: '' };
  const kindOf = (sl) => { const p = plugin(sl.pluginId.value); return AddOnLogic.pluginKind(p?.categories ?? [], `${p?.name.value ?? ''} ${sl.pluginName.value ?? ''}`); };
  const kindLabel = (sl) => { const p = plugin(sl.pluginId.value); return KIND_LABEL[AddOnLogic.pluginKind(p?.categories ?? [], `${p?.name.value ?? ''} ${sl.pluginName.value ?? ''}`)] || (p?.categories?.[0] ?? ''); };

  // The knobs a plugin shows: the user's choice for that plugin, or chosen on their own by kind.
  const knobsFor = (sl) => {
    const pid = sl.pluginId.value;
    if (knobSets[pid]) return knobSets[pid];
    const p = plugin(pid);
    return AddOnLogic.defaultKnobs(sl.params ?? [], { categories: p?.categories ?? [], name: `${p?.name.value ?? ''} ${sl.pluginName.value ?? ''}`, eqReadable: bandsOf(sl).length > 0 });
  };
  const KIND_NAMES = { audio: 'Audio', instrument: 'Instrument', bus: 'Bus', cue: 'Cue', master: 'Main output', other: 'Channel' };

  function panelEmpty() {
    const el = document.createElement('div'); el.className = 'panel empty';
    el.innerHTML = '<div class="pempty">Select a channel to see its EQ, inserts, sends and knobs here.</div>';
    return el;
  }

  /** A knob for a control: drag up or down (Shift for fine), wheel, double-click for its default. */
  function knob(ctrl, { label, bindings, onMenu, cls = '' }) {
    const k = document.createElement('div');
    k.className = `knob ${cls}`;
    k.innerHTML = '<div class="kw"><svg viewBox="0 0 48 48"><path class="kt"/><path class="kv"/><circle class="kc" cx="24" cy="24" r="12.5"/><line class="kp" x1="24" y1="24" x2="24" y2="14"/></svg></div><div class="kl"></div><div class="kd"></div>';
    const kw = k.querySelector('.kw'), kv = k.querySelector('.kv'), kp = k.querySelector('.kp');
    k.querySelector('.kl').textContent = label; k.querySelector('.kl').title = label;
    const arc = (a0, a1, r = 19) => { const p = (a) => [24 + r * Math.cos(a), 24 + r * Math.sin(a)]; const [x0, y0] = p(a0), [x1, y1] = p(a1); return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
    const A0 = Math.PI * 0.75, SPAN = Math.PI * 1.5;
    k.querySelector('.kt').setAttribute('d', arc(A0, A0 + SPAN));
    const draw = (v) => {
      v = Math.min(1, Math.max(0, v ?? 0));
      kv.setAttribute('d', v > 0.002 ? arc(A0, A0 + SPAN * v) : '');
      const a = A0 + SPAN * v; kp.setAttribute('x2', (24 + 9 * Math.cos(a)).toFixed(2)); kp.setAttribute('y2', (24 + 9 * Math.sin(a)).toFixed(2));
    };
    draw(ctrl.normalized.value);
    bindings.on(ctrl.normalized, () => draw(ctrl.normalized.value));
    const kd = k.querySelector('.kd');
    const showD = () => { kd.textContent = ctrl.display.value ?? ''; };
    showD(); bindings.on(ctrl.display, showD);
    Luna.bindDrag(kw, ctrl, { bindings, label, axis: 'y', pixelsPerUnit: 160, step: 0.01, render: draw, onError: report, reset: false });
    kw.addEventListener('dblclick', () => ctrl.resetToDefault().catch(report));
    if (onMenu) k.oncontextmenu = (e) => { e.preventDefault(); onMenu(e); };
    return k;
  }

  function panel(s, ch, bindings) {
    const info = AddOnLogic.info(ch);
    const el = document.createElement('div');
    el.className = 'panel'; el.dataset.id = ch.id;
    el.innerHTML = `
      <div class="ph"><i class="pcol"></i><button class="mv l" title="Move left in LUNA (Option+←)">◀</button><div class="pt"><div class="pn"></div><div class="pk"></div></div><button class="mv r" title="Move right in LUNA (Option+→)">▶</button><div class="pv"></div><button class="pclose" title="Close the panel: the channel opens in place again" aria-label="Close the panel">×</button></div>
      <div class="psec"><div class="ptitle"><span>Channel EQ</span><span class="eqname"></span><span class="sp"></span><button class="pbtn eqmap" title="Choose which of the plugin's parameters are each band">Bands</button><button class="pbtn eqbig" title="Open the EQ large">⤢</button></div><div class="eq"></div></div>
      <div class="psec"><div class="ptitle"><span>Inserts</span></div><div class="tiles"></div><div class="lvl" title="Level coming out of the plugins (the channel's level with its fader taken out). Red at 0 dBFS and above: it is clipping"><span class="grl">OUT</span><div class="lvbar"><i class="lvv"></i><i class="lvp"></i></div><span class="lvn">−∞</span></div></div>
      <div class="psec"><div class="ptitle"><span>Sends &amp; pan</span><span class="sp"></span></div><div class="krow sends"></div></div>
      <div class="pparams"></div>`;
    const c = AddOnLogic.cssColor(ch.color.value) ?? 'var(--accent)';
    el.querySelector('.pcol').style.background = c;
    const pn = el.querySelector('.pn');
    const renderName = () => { pn.textContent = ch.name.value ?? ch.id; }; renderName(); bindings.on(ch.name, renderName);
    const g = groups[ch.id];
    el.querySelector('.pk').textContent = `${KIND_NAMES[info.kind] ?? ''}${g ? ` · Group ${g}` : ''}`;
    el.querySelector('.pclose').onclick = () => onDockClick(true);
    const pv = el.querySelector('.pv');
    const renderVol = () => { pv.textContent = ch.gain.display.value ? `${ch.gain.display.value} dB`.replace(/dB dB/, 'dB') : ''; }; renderVol(); bindings.on(ch.gain.display, renderVol);
    for (const [cls, dir] of [['l', -1], ['r', 1]]) {
      const b = el.querySelector(`.mv.${cls}`);
      if (!AddOnLogic.movable(ch)) b.remove(); else { b.disabled = !canMove(ch, dir); b.onclick = () => void onMove(ch, dir); }
    }

    // EQ
    const eqBox = el.querySelector('.eq'), eqSlots = eqSlotsOf(ch);
    if (eqSlots.length === 0 && eqSlotsOf(ch, { all: true }).length) {
      eqBox.closest('.psec').remove();   // an EQ with no curve to draw: its knobs show below
    } else if (eqSlots.length === 0) {
      eqBox.innerHTML = '<div class="pnone">No EQ on this channel. <button class="pbtn">Load an EQ…</button></div>';
      el.querySelector('.eqmap').remove(); el.querySelector('.eqbig').remove();
      const free = AddOnLogic.freeEffectSlot(ch), b = eqBox.querySelector('button');
      if (free) b.onclick = () => openPluginPicker(b, ch, free); else b.remove();
    } else {
      const chips = document.createElement('div'); chips.className = 'chips'; eqBox.after(chips);
      eqView(eqBox, ch, eqSlots, bindings, { range: 12, label: el.querySelector('.eqname'), readout: (rows) => bandChips(chips, rows) });
      el.querySelector('.eqbig').onclick = () => openEqLarge(ch);
      // Bands are found on their own (built-in maps and names); nothing to set up here.
      el.querySelector('.eqmap').remove();
    }

    // Inserts as tiles: click opens the plugin in LUNA, the dot turns it on or off, right-click for more.
    const tiles = el.querySelector('.tiles');
    for (const { slot, name, error, place } of AddOnLogic.inserts(ch, pluginName)) {
      const t = document.createElement('div'); t.className = `tile${place ? ' fixed' : ''}`; t.dataset.kind = kindOf(slot);
      t.innerHTML = '<div class="tt"><span class="tn"></span></div><div class="tb"><span class="ts"></span><button class="tshow" aria-label="Show its controls below"></button><button class="tdot" aria-label="Bypass"></button></div>';
      const sb = t.querySelector('.tshow');
      const paintShow = () => { const on = showsControls(ch, slot); sb.classList.toggle('on', on); sb.title = on ? 'Its controls (and gain reduction, on a compressor) show below. Click to hide them.' : 'Click to show its main controls below (and gain reduction, on a compressor).'; };
      paintShow();
      sb.onclick = (e) => { e.stopPropagation(); setShowsControls(ch, slot, !showsControls(ch, slot)); rerender(); };
      t.querySelector('.tn').textContent = place ? `${place}: ${name}` : name; t.title = error ? `${name}: ${error}` : `${name}: click to open it in LUNA, right-click for more`;
      const dot = t.querySelector('.tdot'), ts = t.querySelector('.ts');
      const renderIn = () => { const on = isIn(slot); dot.classList.toggle('on', on); t.classList.toggle('bypassed', !on); ts.textContent = error ? 'Error' : on ? kindLabel(slot) : 'Bypassed'; };
      renderIn(); bindIn(bindings, slot, renderIn);
      const renderOpen = () => t.classList.toggle('open', slot.editorOpen.value === true); renderOpen(); bindings.on(slot.editorOpen, renderOpen);
      dot.title = 'Bypass: lit = the plugin is processing, dark = bypassed';
      dot.onclick = (e) => { e.stopPropagation(); toggleIn(slot).catch(report); };
      t.onclick = () => { const opening = slot.editorOpen.value !== true; (opening ? slot.openEditor() : slot.closeEditor()).catch((e) => report(`${name}: ${e?.message ?? e}`)); };
      const used = ch.effectSlots.filter((sl) => !sl.isEmpty), pos = used.indexOf(slot);
      const move = (to) => { say(`Moving ${name}…`); AddOnLogic.movePlugin(session, ch, pos, to).then(() => say(`Moved ${name}`)).catch(report); };
      // Drag a tile onto another to change their order, as in the wide strip's list: the same
      // LUNA insert order, so both always agree.
      if (pos >= 0 && used.length > 1) {
        t.draggable = true;
        t.ondragstart = (e) => { e.dataTransfer.setData('text/x-cm-insert', `${ch.id}:${pos}`); e.dataTransfer.effectAllowed = 'move'; t.classList.add('dragging'); };
        t.ondragend = () => t.classList.remove('dragging');
        t.ondragover = (e) => { if ([...e.dataTransfer.types].includes('text/x-cm-insert')) { e.preventDefault(); t.classList.add('dropto'); } };
        t.ondragleave = () => t.classList.remove('dropto');
        t.ondrop = (e) => {
          e.preventDefault(); t.classList.remove('dropto');
          const [cid, p] = (e.dataTransfer.getData('text/x-cm-insert') || '').split(':');
          if (cid !== ch.id || Number(p) === pos) return;
          const name0 = used[Number(p)] ? AddOnLogic.slotName(used[Number(p)], pluginName) : '';
          say(`Moving ${name0}…`);
          AddOnLogic.movePlugin(session, ch, Number(p), pos).then(() => say(`Moved ${name0}`)).catch(report);
        };
      }
      t.oncontextmenu = (e) => {
        e.preventDefault();
        openMenu(e, [
          { label: showsControls(ch, slot) ? 'Hide its controls below' : 'Show its controls below', run: () => { setShowsControls(ch, slot, !showsControls(ch, slot)); rerender(); } },
          { label: 'Choose knobs…', run: () => openKnobPicker(t, ch, slot, name) },
          { label: 'Copy its parameters (for support)', run: async () => { await slot.controls.load().catch(() => undefined); const text = `${name}\n` + AddOnLogic.liveParams(slot.params ?? []).map((c) => `${c.name.value ?? c.id}\t${c.display.value ?? ''}${c.discrete?.value ? `\t[${(c.displayValues?.value ?? []).slice(0, 8).join(' / ')}]` : ''}`).join('\n'); try { if (await AddOnCopy(text)) say(`Parameters of ${name} copied`); } catch { report('Could not copy'); } } },
          ...(pos > 0 ? [{ label: 'Move left', run: () => move(pos - 1) }] : []),
          ...(pos >= 0 && pos < used.length - 1 ? [{ label: 'Move right', run: () => move(pos + 1) }] : []),
          ...(place ? [] : [{ label: 'Replace…', run: () => openPluginPicker(t, ch, slot, name) }]),
          { label: isIn(slot) ? 'Bypass' : 'Turn on', run: () => toggleIn(slot).catch(report) },
          ...(place ? [] : [{ label: 'Remove', danger: true, run: () => { say(`Removing ${name}…`); AddOnLogic.removePlugin(slot).then(() => say(`Removed ${name}`)).catch(report); } }]),
        ]);
      };
      tiles.append(t);
    }
    const free = AddOnLogic.freeEffectSlot(ch);
    if (free) {
      const t = document.createElement('button'); t.className = 'tile add'; t.innerHTML = '<div class="tt"><span class="tn">+</span></div><div class="ts">Add a plugin</div>';
      t.onclick = () => openPluginPicker(t, ch, free);
      tiles.append(t);
    }

    // The level out of the plugin chain, to see it does not clip: the channel's meter with the
    // fader taken out, as a bar with a held peak (red from 0 dBFS).
    {
      const box = el.querySelector('.lvl'), bar = box.querySelector('.lvv'), pk = box.querySelector('.lvp'), num = box.querySelector('.lvn');
      let peak = -Infinity, peakAt = 0;
      const pos = (db) => `${(AddOnLogic.meterPos(Math.min(6, db)) * 100).toFixed(1)}%`;
      const tick = () => {
        const fader = typeof ch.gain.real.value === 'number' ? ch.gain.real.value : 0;
        const db = AddOnLogic.levelDb(ch.meter.max) - fader, now = performance.now();
        if (db >= peak || now - peakAt > 2000) { peak = db; peakAt = now; }
        bar.style.width = Number.isFinite(db) ? pos(db) : '0%';
        bar.style.background = db >= -0.05 ? '#ff5050' : db > -6 ? '#e8c53a' : '#3fbf6a';
        pk.style.left = Number.isFinite(peak) ? pos(peak) : '0%';
        box.classList.toggle('hot', peak >= -0.05);
        num.textContent = Number.isFinite(peak) && peak > -80 ? `${peak > 0 ? '+' : ''}${peak.toFixed(1)}` : '−∞';
      };
      bindings.add(ch.meter.onChange(tick));
      const idle = setInterval(tick, 150); bindings.add(() => clearInterval(idle));
      tick();
    }

    // Sends and pan as knobs.
    const krow = el.querySelector('.sends');
    for (const { send, to } of AddOnLogic.sends(ch)) {
      const k = knob(send.gain, { label: to, bindings, cls: 'send', onMenu: (e) => openMenu(e, [
        { label: send.mute.on ? 'Unmute send' : 'Mute send', run: () => send.mute.toggle().catch(report) },
        { label: send.preFader.on ? 'Post-fader' : 'Pre-fader', run: () => send.preFader.toggle().catch(report) },
        { label: 'Change bus…', run: () => openBusPicker(k, ch, send) },
        { label: 'Remove', danger: true, run: () => send.unassign().then(() => say(`Removed send to ${to}`)).catch(report) },
      ]) });
      const flags = () => { k.classList.toggle('muted', send.mute.on); k.classList.toggle('pre', send.preFader.on); };
      flags(); bindings.on(send.mute.real, flags); bindings.on(send.preFader.real, flags);
      k.title = `Send to ${to}. Right-click: mute, pre-fader, change bus, remove`;
      krow.append(k);
    }
    const pans = ch.main.pans ?? [];
    pans.forEach((pc, i) => krow.append(knob(pc, { label: pans.length > 1 ? (i ? 'Pan R' : 'Pan L') : 'Pan', bindings, cls: 'pan' })));
    if (AddOnLogic.freeSend(ch)) {
      const add = document.createElement('button'); add.className = 'kadd'; add.textContent = '+ Send'; add.title = 'Send this channel to a bus (starts at -inf)';
      add.onclick = () => openBusPicker(add, ch);
      krow.append(add);
    }

    // Each plugin whose controls are shown: its compressor curve and gain reduction when it is a
    // compressor, then its knobs (chosen on their own, or by the user).
    const params = el.querySelector('.pparams');
    for (const sl of loadedSlots(ch)) {
      if (!showsControls(ch, sl)) continue;
      if (!(sl.params ?? []).length) { waitForParams(sl); continue; }
      const byId = new Map(sl.params.map((p) => [p.id, p]));
      const list = knobsFor(sl).map((id) => byId.get(id)).filter(Boolean);
      const model = modelOf(sl);
      if (!list.length && !model) continue;
      const nm = pluginName(sl.pluginId.value) ?? sl.pluginName.value ?? '';
      const sec = document.createElement('div'); sec.className = 'psec';
      sec.innerHTML = '<div class="ptitle"><span class="pkn"></span><span class="sp"></span><span class="dynread"></span><button class="pbtn">Edit</button></div>';
      sec.querySelector('.pkn').textContent = nm; sec.dataset.kind = kindOf(sl); sec.classList.add('pfx');
      const edit = sec.querySelector('.pbtn'); edit.onclick = () => openKnobPicker(edit, ch, sl, nm);
      if (model) {
        const dyn = document.createElement('div'); dyn.className = 'dyn';
        dyn.innerHTML = `${model.kind === 'curve' ? '<div class="dynbox"></div>' : ''}<div class="gr" title="Gain reduction, estimated from the channel's level and the compressor's settings: no plugin reports its own, so take it as a guide"><span class="grl">GR</span><div class="grbar"><i class="grv"></i><i class="grp"></i></div><span class="grn">0.0</span></div>`;
        sec.append(dyn);
        const box = dyn.querySelector('.dynbox');
        if (box) compView(box, sec.querySelector('.dynread'), sl, bindings);
        grMeter(dyn.querySelector('.gr'), ch, sl, bindings, box);
      }
      if (list.length) {
        const row = document.createElement('div'); row.className = 'krow';
        for (const p of list) row.append(knob(p, { label: p.name.value ?? p.id, bindings }));
        sec.append(row);
      }
      params.append(sec);
    }
    return el;
  }

  // Choose which of a plugin's parameters show as knobs (kept per plugin, for every channel).
  function openKnobPicker(anchor, ch, slot, name) {
    const pid = slot.pluginId.value; if (!pid) return;
    const chosen = new Set(knobsFor(slot));
    const p = openPop(anchor, 'picker knobpick');
    p.el.innerHTML = '<div class="kph"></div><input class="pfind" placeholder="Find a parameter…"><div class="kplist"></div><div class="kpfoot"><span class="kpn"></span><button class="btn kpok">Done</button></div>';
    p.el.querySelector('.kph').textContent = `Knobs for ${name} (up to 8)`;
    const listEl = p.el.querySelector('.kplist'), find = p.el.querySelector('.pfind'), count = p.el.querySelector('.kpn');
    const paint = () => {
      const q = find.value.trim().toLowerCase();
      listEl.replaceChildren(...AddOnLogic.liveParams(slot.params ?? []).filter((x) => !q || String(x.name.value ?? x.id).toLowerCase().includes(q)).map((x) => {
        const r = document.createElement('label'); r.className = 'kpi';
        r.innerHTML = '<input type="checkbox"><span class="kpname"></span><span class="kpval"></span>';
        const cb = r.querySelector('input'); cb.checked = chosen.has(x.id);
        r.querySelector('.kpname').textContent = x.name.value ?? x.id; r.querySelector('.kpval').textContent = x.display.value ?? '';
        cb.onchange = () => { if (cb.checked && chosen.size >= 8) { cb.checked = false; return; } if (cb.checked) chosen.add(x.id); else chosen.delete(x.id); count.textContent = `${chosen.size} / 8`; };
        return r;
      }));
      count.textContent = `${chosen.size} / 8`;
    };
    find.oninput = paint; find.onkeydown = (e) => e.stopPropagation();
    paint();
    const done = () => { knobSets[pid] = slot.params.map((x) => x.id).filter((id) => chosen.has(id)); saveJson(`${STORE_KEY}.knobs`, knobSets); p.close(); rerender(); };
    p.el.querySelector('.kpok').onclick = done;
    p.place();
    find.focus();
  }

  // ---- Plugin scan: every installed EQ and compressor, loaded one at a time on a scratch track ----
  // that is deleted afterwards, to read its parameters (names, displays, steps). The result is
  // copied as text for the developer, who turns it into built-in band maps, and says which EQs
  // already read on their own.
  let scanning = false, scanStop = false;
  // A scan kept from before (the window was closed, or the copy not made yet): offer to copy it.
  setTimeout(() => {
    let saved = null; try { saved = localStorage.getItem('com.fedetrillo.compact_mixer.scan'); } catch { /* none */ }
    if (!saved || scanning || localStorage.getItem('com.fedetrillo.compact_mixer.scan.copied') === saved.length + '') return;
    scanButton('Copy last scan', async () => {
      let ok = false; try { ok = await AddOnCopy(saved); } catch { /* below */ }
      say(ok ? 'Last scan list copied: paste it in a message to the developer.' : 'Could not copy the list', !ok);
      if (ok) { try { localStorage.setItem('com.fedetrillo.compact_mixer.scan.copied', saved.length + ''); } catch { /* fine */ } scanButton('', null); }
    });
  }, 2000);

  // Wait for `p`, but give up after `ms`, or at once when the user stops the scan.
  let stopNow = () => {};
  const timeout = (p, ms, what) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(new Error(`${what}: no answer in ${Math.round(ms / 1000)} s`)), ms); const prev = stopNow; stopNow = () => { prev(); no(new Error('stopped')); }; })]);
  // A button by the status line: Stop while scanning, then Copy the list (a click, so the copy
  // is allowed however long the scan took).
  function scanButton(label, onclick) {
    let b = document.getElementById('scanBtn');
    if (!b) { b = document.createElement('button'); b.id = 'scanBtn'; b.className = 'pbtn scanbtn'; status.after(b); }
    b.textContent = label; b.onclick = onclick; b.hidden = !label;
  }
  async function scanPlugins(s, which = /equali|\beq\b|filter|compress|limit|dynamic|channel/i) {
    if (!s) return;
    if (scanning) return;   // a second click (or a second listener) must not stop it: only Stop does
    scanning = true; scanStop = false;
    const out = [], started = Date.now();
    let scratch;
    const freshTrack = async () => {
      if (scratch) await timeout(s.deleteTracks([scratch.id]), 10000, 'delete').catch(() => undefined);
      [scratch] = await timeout(s.newTrack({ name: 'Compact Mixer scan', trackType: 'audio', stemFormat: 'stereo', count: 1, makeNameUnique: true }), 15000, 'scratch track');
      await timeout(scratch.effects.load(), 10000, 'scratch inserts');
    };
    const result = () => JSON.stringify({ addOn: 'Compact Mixer scan', version: VERSION, luna: luna?.version?.value ?? null, platform: navigator.platform, seconds: Math.round((Date.now() - started) / 1000), stopped: scanStop, plugins: out });
    const keep = () => { try { localStorage.setItem('com.fedetrillo.compact_mixer.scan', result()); } catch { /* too big */ } };
    stopNow = () => {};
    scanButton('Stop scan', () => { scanStop = true; scanButton('Stopping…', null); const f = stopNow; stopNow = () => {}; f(); });
    try {
      await luna.plugins.load();
      // Installed, authorized, and one per name: the native (UADx) version before a UAD-2 DSP one,
      // which needs UA hardware to load and would only wait.
      const rank = (p) => ({ uadx: 0, vst3: 1, au: 2, vst: 3, uad2: 9 }[p.sdkType?.value ?? ''] ?? 5);
      const byName = new Map();
      for (const p of luna.plugins.items) {
        if (p.installed?.value === false || p.authorized?.value === false || !(p.categories ?? []).some((c) => which.test(c))) continue;
        const k = String(p.name.value ?? p.pluginId.value).toLowerCase();
        if (!byName.has(k) || rank(p) < rank(byName.get(k))) byName.set(k, p);
      }
      const list = [...byName.values()];
      if (!list.length) { say('No EQ or compressor plugins found in LUNA\'s catalog', true); return; }
      await freshTrack();
      for (const [i, pl] of list.entries()) {
        if (scanStop) break;
        stopNow = () => {};
        const id = pl.pluginId.value, name = pl.name.value ?? id;
        say(`Scanning ${i + 1}/${list.length}: ${name}… (one that does not load in 25 s is skipped: let it run)`);
        stopNow = () => {};
        const row = { id, name, maker: pl.manufacturer ?? null, cats: pl.categories };
        let fx, stuck = false;
        const t0 = Date.now(); row.steps = [];
        const step = (n) => row.steps.push(`${n} ${Date.now() - t0}ms`);
        try {
          // Each plugin on a track of its own, so no parameter of the one before is read as its own;
          // loaded the way the "+" tile does it.
          if (i > 0) await freshTrack();
          fx = scratch.effectSlots[0];
          if (!fx) throw new Error('scratch track has no insert slot');
          await timeout(fx.setPlugin(id), 25000, 'load'); step('loaded');
          // Parameters arrive over a moment: read until their number holds still.
          let last = -1, still = 0;
          for (let k = 0; k < 24 && still < 2; k++) {
            await timeout(fx.controls.load(), 10000, 'parameters').catch((e) => { row.warn = String(e?.message ?? e); });
            const n = (fx.params ?? []).length;
            still = n === last && n > 0 ? still + 1 : 0; last = n;
            await new Promise((res) => setTimeout(res, 300));
          }
          step('params');
          await new Promise((res) => setTimeout(res, 400));
          const params = (fx?.params ?? []).filter((c) => c.initialized?.value !== null);
          row.params = params.map((c) => {
            const o = { id: c.id, n: c.name.value ?? '', d: c.display.value ?? '', r: c.real.value, v: Math.round((c.normalized.value ?? 0) * 1e4) / 1e4 };
            if (c.discrete?.value) o.steps = (c.displayValues?.value ?? []).slice(0, 40);
            return o;
          });
          row.auto = AddOnLogic.eqBands(params, `${name} ${id}`).length;
          if (fx?.pluginError?.value) row.error = String(fx.pluginError.value);
        } catch (e) { row.error = String(e?.message ?? e); stuck = /no answer/.test(row.error); }
        if (scanStop) { out.push(row); keep(); break; }
        out.push(row); keep();
        if (stuck && !scanStop) await freshTrack().catch(() => undefined);   // start the next one on a clean track
      }
    } catch (e) {
      say(`Scan stopped: ${e?.message ?? e}`, true);
    } finally {
      if (scratch) await timeout(s.deleteTracks([scratch.id]), 10000, 'delete').catch(() => undefined);
      scanning = false;
    }
    if (!out.length) { scanButton('', null); return; }
    const eqs = out.filter((r) => r.cats.some((c) => /equali|\beq\b|filter/i.test(c)));
    const text = result(); keep();
    say(`${scanStop ? 'Stopped after' : 'Scanned'} ${out.length} plugins (${eqs.filter((r) => r.auto > 0).length} of ${eqs.length} EQs already read on their own). Click Copy list and paste it in a message to the developer.`);
    scanButton('Copy list', async () => {
      let ok = false;
      try { ok = await AddOnCopy(text); } catch { /* below */ }
      say(ok ? 'Scan list copied: paste it in a message to the developer.' : 'Could not copy the list', !ok);
      if (ok) { try { localStorage.setItem('com.fedetrillo.compact_mixer.scan.copied', text.length + ''); } catch { /* fine */ } scanButton('', null); }
    });
  }

  // Say which of an EQ plugin's parameters are each band, for an EQ whose names say nothing
  // readable (kept per plugin, for every channel). "Copy list" copies its parameters for a report.
  function openBandMap(ch, slot, eqSlots) {
    const ov = document.createElement('div'); ov.className = 'eqoverlay';
    ov.innerHTML = `<div class="eqpanel bandmap"><div class="eqtop"><span class="t">EQ bands</span><select class="bmslot"></select><button class="x" title="Close (Esc)">✕</button></div>
      <div class="bmhint">Pick, for each band, the plugin's parameter for its frequency, its gain and its width (Q). Compact Mixer reads the curve from them and the points move them.</div>
      <div class="bmrows"></div><div class="bmfoot"><button class="btn bmadd">+ Band</button><button class="btn bmauto">Automatic</button><button class="btn bmcopy">Copy parameter list</button><button class="btn bmscan" title="Load every EQ and compressor you have, one at a time, on a scratch track that is deleted afterwards, and copy their parameters for the developer">Scan all my EQs…</button><span class="sp"></span><button class="btn on bmsave">Save</button></div></div>`;
    const sel = ov.querySelector('.bmslot');
    sel.replaceChildren(...eqSlots.map((sl, i) => Object.assign(document.createElement('option'), { value: String(i), textContent: pluginName(sl.pluginId.value) ?? sl.pluginName.value ?? sl.id })));
    let cur = slot, rows = [];
    const rowsEl = ov.querySelector('.bmrows');
    const paramOpts = () => ['<option value="">—</option>', ...[...cur.params].sort((x, y) => String(x.name.value ?? x.id).localeCompare(String(y.name.value ?? y.id), undefined, { numeric: true })).map((p) => `<option value="${String(p.id).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${(p.name.value ?? p.id).replace(/</g, '&lt;')} (${String(p.display.value ?? '').replace(/</g, '&lt;')})</option>`)].join('');
    const load = () => {
      const m = eqMaps[cur.pluginId.value];
      rows = m?.length ? m.map((x) => ({ ...x })) : bandsOf(cur).map((b) => ({ type: b.type, freq: b.refs?.freq?.id ?? '', gain: b.refs?.gains?.[0]?.p.id ?? '', q: b.refs?.q?.id ?? '' }));
      if (!rows.length) rows = [{ type: 'bell', freq: '', gain: '', q: '' }];
      paint();
    };
    const paint = () => {
      const opts = paramOpts();
      rowsEl.replaceChildren(...rows.map((r, i) => {
        const d = document.createElement('div'); d.className = 'bmrow';
        d.innerHTML = `<b>${i + 1}</b><select class="ty"><option value="bell">Bell</option><option value="lowshelf">Low shelf</option><option value="highshelf">High shelf</option><option value="hpf">High-pass</option><option value="lpf">Low-pass</option></select>
          <label>Freq<select class="f">${opts}</select></label><label>Gain<select class="g">${opts}</select></label><label>Q<select class="q">${opts}</select></label><button class="btn rm" title="Remove this band">✕</button>`;
        const [ty, f, gg, q] = ['.ty', '.f', '.g', '.q'].map((x) => d.querySelector(x));
        ty.value = r.type; f.value = r.freq; gg.value = r.gain; q.value = r.q;
        ty.onchange = () => { r.type = ty.value; }; f.onchange = () => { r.freq = f.value; }; gg.onchange = () => { r.gain = gg.value; }; q.onchange = () => { r.q = q.value; };
        d.querySelector('.rm').onclick = () => { rows.splice(i, 1); paint(); };
        return d;
      }));
    };
    sel.onchange = () => { cur = eqSlots[Number(sel.value)]; load(); };
    sel.value = String(Math.max(0, eqSlots.indexOf(slot)));
    ov.querySelector('.bmadd').onclick = () => { if (rows.length < 8) { rows.push({ type: 'bell', freq: '', gain: '', q: '' }); paint(); } };
    ov.querySelector('.bmauto').onclick = () => { delete eqMaps[cur.pluginId.value]; saveJson(`${STORE_KEY}.eqmaps`, eqMaps); load(); };
    ov.querySelector('.bmscan').onclick = () => { close(); void scanPlugins(session); };
    ov.querySelector('.bmcopy').onclick = async () => {
      const text = `${pluginName(cur.pluginId.value) ?? ''} (${cur.pluginId.value})\n` + cur.params.map((p) => `${p.id}\t${p.name.value ?? ''}\treal=${p.real.value}\tnorm=${p.normalized.value}\t${p.display.value ?? ''}${p.discrete.value ? `\tsteps: ${(p.displayValues.value ?? []).join(' | ')}` : ''}`).join('\n');
      try { await AddOnCopy(text); say('Parameter list copied'); } catch { report('Could not copy the list'); }
    };
    const close = () => { ov.remove(); window.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    ov.querySelector('.bmsave').onclick = () => {
      const keep = rows.filter((r) => r.freq);
      if (keep.length) eqMaps[cur.pluginId.value] = keep; else delete eqMaps[cur.pluginId.value];
      saveJson(`${STORE_KEY}.eqmaps`, eqMaps); close(); rerender();
    };
    window.addEventListener('keydown', onKey, true);
    ov.addEventListener('pointerdown', (e) => { if (e.target === ov) close(); });
    ov.querySelector('.x').onclick = close;
    document.body.append(ov);
    load();
  }

  // ---- dB ruler -----------------------------------------------------------------------------------
  // One scale at the left of the strips, lined up with the lanes (every lane has the same top and
  // height): the audio level in dBFS, as LUNA's meters mark it, 0 at the top.
  function renderRuler() {
    const ruler = $('ruler');
    const rl = ruler.querySelector('.rlane');
    const lane = document.querySelector('#strips .lane') ?? document.querySelector('#masterBox .lane');
    if (!lane) { rl.replaceChildren(); ruler.style.visibility = 'hidden'; return; }
    ruler.style.visibility = '';
    rl.style.top = `${lane.getBoundingClientRect().top - ruler.getBoundingClientRect().top}px`;
    rl.style.height = `${lane.clientHeight}px`;
    let head = ruler.querySelector('.rhead');
    if (!head) { head = document.createElement('div'); head.className = 'rhead'; head.textContent = 'dBFS'; head.title = 'Audio level of the meters, in dBFS'; ruler.append(head); }
    head.style.top = `${Math.max(2, lane.getBoundingClientRect().top - ruler.getBoundingClientRect().top - 30)}px`;
    rl.replaceChildren(...AddOnLogic.METER_MARKS.map((m) => {
      const d = document.createElement('div');
      d.className = `rmark${m === 0 ? ' zero' : ''}`;
      d.style.top = `${((1 - AddOnLogic.meterPos(m)) * 100).toFixed(2)}%`;
      d.textContent = m === 0 ? '0' : `−${-m}`;
      return d;
    }), Object.assign(document.createElement('div'), { className: 'hover' }));
  }
  /** Show the audio level (dBFS) at lane position `pos` (0 bottom, 1 top) on the ruler; null hides it. */
  function showRulerHover(pos) {
    const hv = $('ruler').querySelector('.hover');
    if (!hv) return;
    if (pos === null) { hv.classList.remove('on'); return; }
    hv.classList.add('on');
    hv.style.top = `${((1 - pos) * 100).toFixed(2)}%`;
    const db = AddOnLogic.meterDb(pos);
    hv.textContent = db === -Infinity ? '−∞' : AddOnLogic.formatDb(db).replace('.0', '');
    hv.title = 'Audio level at the pointer (dBFS)';
  }
  // Keep it lined up when the window or the strips change size.
  new ResizeObserver(() => renderRuler()).observe($('strips'));

  // ---- Transport bar -------------------------------------------------------------------------------
  let transportBindings = new Luna.Bindings();
  function bindTransport(s) {
    transportBindings.dispose();
    const tb = transportBindings = new Luna.Bindings();
    page.add(() => tb.dispose());
    const t = s.transport;
    $('rtz').onclick = () => t.returnToZero().catch(report);
    // Bar steps move the play start and keep the loop (a seek would reset the loop marks).
    $('barBack').onclick = () => t.setPlayStart({ bar: Math.max(1, AddOnLogic.currentBar(t) - 1) }).catch(report);
    $('barFwd').onclick = () => t.setPlayStart({ bar: AddOnLogic.currentBar(t) + 1 }).catch(report);
    $('stop').onclick = () => t.stop().catch(report);
    $('play').onclick = () => t.toggle().catch(report);
    $('rec').onclick = () => t.toggleRecord().catch(report);
    $('loop').onclick = () => t.looping.set(!t.looping.value).catch(report);

    // Cues: the headphone mixes are Cue Mixes' job; this opens it (installed from UA Universe).
    $('cuesBtn').onclick = async () => {
      try {
        await luna.gui.addOns.load();
        const cm = luna.gui.addOns.items.find((a) => String(a.addOnId.value ?? '').toLowerCase() === 'com.fedetrillo.cuemixes');
        if (cm) {
          // LUNA can only "show" another Add On: like its menu item, that closes it only when it is
          // already in front, and a click here puts Compact Mixer in front. So: open when it is not
          // open; when it is, show it twice (to the front, then closed).
          await cm.instances.load().catch(() => undefined);
          const open = cm.instances.items.some((i) => i.target.value === 'window' && (i.width.value ?? 0) > 0);
          if (!open) { await cm.show(); say('Cue Mixes opened'); }
          else { await cm.show(); await new Promise((r) => setTimeout(r, 180)); await cm.show(); say('Cue Mixes closed'); }
        }
        else say('Cue Mixes is not installed: find it in LUNA\'s Add Ons browser (UA Universe), it sets the headphone mixes of this session', true);
      } catch (e) { report(`Could not open Cue Mixes: ${e?.message ?? e}`); }
    };

    // A/B, shared with the AB Monitor Add On through LUNA itself (the two buses' mutes).
    let abCue;
    let abOffs = [];
    const renderAB = () => {
      const st = AddOnLogic.abState(s, abCue);
      const ready = !!abCue;
      for (const [id, x] of [['abA', 'A'], ['abB', 'B']]) {
        $(id).disabled = !ready;
        $(id).classList.toggle('on', ready && (st === x || st === 'both'));
        $(id).title = !ready ? 'Prepare MIX in the AB Monitor Add On to use A/B here'
          : x === 'A' ? 'Listen on A (Main Output)' : `Listen on B (${abCue.name.value ?? 'cue'})`;
      }
    };
    const findAB = async () => {
      await AddOnLogic.abLoad(s);
      const cue = AddOnLogic.abCue(s);
      if (cue !== abCue) {
        abCue = cue;
        abOffs.forEach((off) => off()); abOffs = [];
        for (const bus of [s.master, cue].filter(Boolean)) abOffs.push(bus.mute.real.onChange(renderAB));
      }
      renderAB();
    };
    tb.add(() => abOffs.forEach((off) => off()));
    $('abA').onclick = () => abCue && AddOnLogic.abListen(s, abCue, 'A').catch(report);
    $('abB').onclick = () => abCue && AddOnLogic.abListen(s, abCue, 'B').catch(report);
    tb.on(s.buses, () => void findAB().catch(() => undefined));
    const abTimer = setInterval(() => { if (!document.hidden) void findAB().catch(() => undefined); }, 2000);   // MIX or its cue set later in AB Monitor
    tb.add(() => clearInterval(abTimer));
    void findAB().catch(() => undefined);
    const renderState = () => {
      const playing = t.playing.value === true;
      const rec = t.recordEnabled.value === true;
      $('play').classList.toggle('on', playing);
      $('rec').classList.toggle('on', rec);
      $('rec').classList.toggle('waiting', rec && !playing);
      $('loop').classList.toggle('on', t.looping.value === true);
    };
    const renderPos = () => {
      $('barbeat').textContent = Luna.formatBarBeat(t.location.value?.bar_beat);
      const bpm = t.tempo.value;
      $('tempo').textContent = typeof bpm === 'number' ? `${Math.round(bpm * 100) / 100} BPM` : '— BPM';
      $('sig').textContent = Luna.formatTimeSignature(t.timeSignature.value);
    };
    renderState(); renderPos();
    tb.on(t.playing, renderState);
    tb.on(t.recordEnabled, renderState);
    tb.on(t.looping, renderState);
    tb.on(t.location, renderPos);
    bindLunaMixerButton(tb);
    // Smooth MM:SS.s clock, interpolated between LUNA's location pushes while playing.
    tb.add(Luna.bindClock($('minsec'), t));
  }

  // "LUNA Mixer": show LUNA's own Mixer in its main window and fold this window down to a thin bar
  // (transport + a "Compact Mixer" button), so LUNA's mixer is in view. An Add On cannot hide its
  // own window, but it can resize it (AddOnInstance.resize). "Compact Mixer" unfolds it again at
  // its size and puts LUNA back on the page it showed before. Going to another page in LUNA itself
  // also unfolds it.
  const BAR_W = 640, BAR_H = 38;
  let me;                    // this page's AddOnInstance; undefined outside LUNA
  let folded = null;         // { w, h, back } while folded
  async function bindLunaMixerButton(tb) {
    const btn = $('lunaMixer');
    let ok = false;
    try { ok = await luna.gui.available(); if (ok) await luna.gui.windows.load(); } catch { ok = false; }
    btn.hidden = !ok;
    if (!ok) return;
    try { me = me ?? await luna.gui.thisInstance(); } catch { me = undefined; }
    const page = luna.gui.main.page;   // the main window's page: writable for mixer, timeline, home…
    let back = 'timeline';
    const render = () => {
      if (page.value && page.value !== 'mixer') back = page.value;
      btn.classList.toggle('on', !!folded);
      btn.querySelector('span').textContent = folded ? 'Compact Mixer' : 'LUNA Mixer';
      btn.title = folded ? 'Back to the Compact Mixer' : "Show LUNA's own Mixer and fold this window to a bar";
    };
    const fold = async () => {
      folded = { w: me?.width.value ?? window.innerWidth, h: me?.height.value ?? window.innerHeight, back };
      document.body.classList.add('folded');
      render();
      await page.set('mixer');
      if (me) await me.resize(Math.min(BAR_W, folded.w), BAR_H);
    };
    const unfold = async (returnPage = true) => {
      const f = folded;
      folded = null;
      document.body.classList.remove('folded');
      render();
      if (me && f) await me.resize(f.w, f.h);
      if (returnPage && f && page.value === 'mixer') await page.set(f.back);
      renderRuler();
    };
    render();
    tb.on(page, () => {
      render();
      if (folded && page.value && page.value !== 'mixer') unfold(false).catch(report);   // LUNA moved on by itself
    });
    btn.onclick = () => (folded ? unfold() : fold()).catch(report);
  }

  // ---- Name and version ----------------------------------------------------------------------
  // Written here (a test checks it matches manifest.json). Updates come through LUNA's own Add On
  // marketplace notice, so the page asks no server.
  const VERSION = '1.5.1';
  const showVersion = () => { $('appver').textContent = `v${VERSION}`; };
  // Alt-click on the version copies a report to send when something looks wrong.
  const errors = [];
  window.addEventListener('error', (e) => { errors.push(String(e.message)); errors.splice(0, errors.length - 10); });
  $('appver').title = 'Alt-click: copy a report · Alt+Shift-click: scan your EQs and compressors';
  $('appver').addEventListener('click', async (ev) => {
    if (!ev.altKey) return;
    if (ev.shiftKey) { void scanPlugins(session); return; }
    const chans = session ? session.tracks.items.map((tk) => ({ name: tk.name.value, kind: tk.trackType?.value ?? null, fx: (tk.loadedEffects ?? []).map((f) => { const c = bypassCtl(f); return { name: pluginName(f.pluginId.value) ?? f.pluginName?.value ?? null, in: f.in.value, shown: isIn(f), power: f.pluginPower?.value, bypassControl: f.bypassControl?.value ?? null, activeLow: f.bypassControlActiveLow?.value ?? null, ctl: c ? { real: c.real.value, value: c.value?.value, display: c.display.value } : null }; }) })) : [];
    const text = JSON.stringify({ addOn: 'Compact Mixer', version: VERSION, luna: luna?.version?.value ?? null, platform: navigator.platform, ua: navigator.userAgent, window: window.AddOnWinFit?.info?.() ?? null, view, session: session?.name.value ?? null, channels: chans.length, chans: chans.slice(0, 64), errors }, null, 2);
    try { if (await AddOnCopy(text)) say('Report copied: paste it in a message to the developer'); } catch { /* nothing */ }
  });


  // ---- Quick guide ---------------------------------------------------------------------------
  // The mixer itself is in English; its short guide comes in seven languages, chosen first.
  const GUIDE = {"en":{"help":"Quick guide","helpBtn":"Guide","tNext":"Next","tBack":"Back","tSkip":"Skip","tDone":"Got it","zt":"Always at hand","z":"Open this guide again whenever you need it with the Guide button.","_name":"English","langT":"Choose the guide’s language","langX":"This short guide will use it.","q1t":"Transport","q1":"Return to zero, jump a bar, stop, play, record and loop, with the position and tempo. LUNA Mixer shows LUNA’s own mixer and folds this window to a thin bar; A / B switches speakers with AB Monitor.","q2t":"Find your channels","q2":"Filter by name (commas for several: vox, gtr), by kind and by track colour. Show all brings every channel back.","q3t":"The strips","q3":"The lane is the meter and the fader: drag anywhere on it, double-click for 0 dB. Click a channel to open it wide; its panel button docks it on the right, × closes it. Click outside the channels (or Esc) to make them narrow again. The chip under the fader puts it in a fader group.","q4t":"Mix tools","q4":"Snapshots saves the mix and recalls it in one click. By name groups and colours tracks by their names, Cues opens Cue Mixes for the headphone mixes. Groups suspends the fader groups, S and M clear every solo and mute, ⇔ changes the strip width and ◐ the theme and colour.","q5t":"Inserts, EQ and dynamics","q5":"Each insert shows its kind by colour (EQ green, dynamics blue, reverb red, delay yellow, modulation purple, saturation orange), its LED says on or bypassed and ≡ shows its knobs below. Drag tiles to reorder. Drag the coloured EQ points or type in the band cards; compressors show an estimated gain reduction and OUT the level leaving the plugins."},"es":{"help":"Guía rápida","helpBtn":"Guía","tNext":"Siguiente","tBack":"Atrás","tSkip":"Saltar","tDone":"Entendido","zt":"Siempre a mano","z":"Vuelve a esta guía cuando la necesites con el botón Guía.","_name":"Español","langT":"Elige el idioma de la guía","langX":"Esta guía rápida lo usará.","q1t":"Transporte","q1":"Volver al inicio, saltar un compás, parar, reproducir, grabar y loop, con la posición y el tempo. LUNA Mixer muestra el mezclador de LUNA y pliega esta ventana a una barra fina; A / B cambia de altavoces junto con AB Monitor.","q2t":"Encuentra tus canales","q2":"Filtra por nombre (con comas para varios: vox, gtr), por tipo y por color de pista. Show all vuelve a mostrarlos todos.","q3t":"Las tiras","q3":"El carril es el medidor y el fader: arrastra en cualquier punto, doble clic para 0 dB. Haz clic en un canal para abrirlo ancho; su botón de panel lo acopla a la derecha y × lo cierra. Haz clic fuera de los canales (o Esc) para volver a estrecharlos. La pastilla bajo el fader lo mete en un grupo de faders.","q4t":"Herramientas de mezcla","q4":"Snapshots guarda la mezcla y la recupera con un clic. By name agrupa y colorea las pistas por su nombre y Cues abre Cue Mixes para las mezclas de auriculares. Groups suspende los grupos de faders, S y M quitan todos los solos y mutes, ⇔ cambia el ancho de las tiras y ◐ el tema y el color.","q5t":"Inserts, EQ y dinámica","q5":"Cada insert muestra su tipo por color (EQ verde, dinámica azul, reverb rojo, delay amarillo, modulación morado, saturación naranja); su LED indica si está activo o en bypass y ≡ muestra sus knobs debajo. Arrastra las fichas para reordenarlas. Arrastra los puntos de color de la EQ o escribe en las tarjetas de banda; los compresores muestran una reducción de ganancia estimada y OUT el nivel que sale de los plugins."},"ca":{"help":"Guia ràpida","helpBtn":"Guia","tNext":"Següent","tBack":"Enrere","tSkip":"Saltar","tDone":"Entesos","zt":"Sempre a mà","z":"Torna a aquesta guia quan la necessitis amb el botó Guia.","_name":"Català","langT":"Tria l’idioma de la guia","langX":"Aquesta guia ràpida el farà servir.","q1t":"Transport","q1":"Tornar a l’inici, saltar un compàs, aturar, reproduir, gravar i loop, amb la posició i el tempo. LUNA Mixer mostra el mesclador de LUNA i plega aquesta finestra a una barra fina; A / B canvia d’altaveus juntament amb AB Monitor.","q2t":"Troba els teus canals","q2":"Filtra per nom (amb comes per a diversos: vox, gtr), per tipus i per color de pista. Show all torna a mostrar-los tots.","q3t":"Les tires","q3":"El carril és el mesurador i el fader: arrossega en qualsevol punt, doble clic per a 0 dB. Fes clic en un canal per obrir-lo ample; el seu botó de panell l’acobla a la dreta i × el tanca. Fes clic fora dels canals (o Esc) per tornar a estretir-los. La pastilla sota el fader el posa en un grup de faders.","q4t":"Eines de mescla","q4":"Snapshots desa la mescla i la recupera amb un clic. By name agrupa i acoloreix les pistes pel nom i Cues obre Cue Mixes per a les mescles d’auriculars. Groups suspèn els grups de faders, S i M treuen tots els solos i mutes, ⇔ canvia l’amplada de les tires i ◐ el tema i el color.","q5t":"Inserts, EQ i dinàmica","q5":"Cada insert mostra el seu tipus per color (EQ verd, dinàmica blau, reverb vermell, delay groc, modulació lila, saturació taronja); el seu LED indica si és actiu o en bypass i ≡ mostra els knobs a sota. Arrossega les fitxes per reordenar-les. Arrossega els punts de color de l’EQ o escriu a les targetes de banda; els compressors mostren una reducció de guany estimada i OUT el nivell que surt dels plugins."},"fr":{"help":"Guide rapide","helpBtn":"Guide","tNext":"Suivant","tBack":"Retour","tSkip":"Passer","tDone":"Compris","zt":"Toujours à portée","z":"Rouvrez ce guide quand vous voulez avec le bouton Guide.","_name":"Français","langT":"Choisissez la langue du guide","langX":"Ce petit guide l’utilisera.","q1t":"Transport","q1":"Retour au début, une mesure avant ou arrière, stop, lecture, enregistrement et boucle, avec la position et le tempo. LUNA Mixer affiche la console de LUNA et replie cette fenêtre en une fine barre ; A / B change d’enceintes avec AB Monitor.","q2t":"Trouvez vos canaux","q2":"Filtrez par nom (virgules pour plusieurs : vox, gtr), par type et par couleur de piste. Show all les réaffiche tous.","q3t":"Les tranches","q3":"La piste est à la fois le vumètre et le fader : faites glisser n’importe où, double-clic pour 0 dB. Cliquez sur un canal pour l’ouvrir en large ; son bouton de panneau l’ancre à droite et × le ferme. Cliquez hors des canaux (ou Échap) pour les rétrécir. La pastille sous le fader le met dans un groupe de faders.","q4t":"Outils de mixage","q4":"Snapshots enregistre le mix et le rappelle en un clic. By name groupe et colore les pistes selon leur nom, Cues ouvre Cue Mixes pour les mix casque. Groups suspend les groupes de faders, S et M retirent tous les solos et mutes, ⇔ change la largeur des tranches et ◐ le thème et la couleur.","q5t":"Inserts, EQ et dynamique","q5":"Chaque insert montre son type par sa couleur (EQ vert, dynamique bleu, reverb rouge, delay jaune, modulation violet, saturation orange) ; sa LED dit s’il est actif ou bypassé et ≡ affiche ses potards dessous. Faites glisser les tuiles pour les réordonner. Déplacez les points colorés de l’EQ ou tapez dans les cartes de bande ; les compresseurs affichent une réduction de gain estimée et OUT le niveau en sortie des plugins."},"de":{"help":"Kurzanleitung","helpBtn":"Anleitung","tNext":"Weiter","tBack":"Zurück","tSkip":"Überspringen","tDone":"Verstanden","zt":"Immer zur Hand","z":"Öffne diese Anleitung jederzeit wieder mit dem Button Anleitung.","_name":"Deutsch","langT":"Wähle die Sprache der Anleitung","langX":"Diese kurze Anleitung verwendet sie.","q1t":"Transport","q1":"Zum Anfang, einen Takt vor oder zurück, Stopp, Wiedergabe, Aufnahme und Loop, mit Position und Tempo. LUNA Mixer zeigt LUNAs eigenen Mixer und klappt dieses Fenster zu einer schmalen Leiste; A / B schaltet die Lautsprecher zusammen mit AB Monitor um.","q2t":"Finde deine Kanäle","q2":"Filtere nach Name (Kommas für mehrere: vox, gtr), nach Art und nach Spurfarbe. Show all zeigt wieder alle.","q3t":"Die Kanalzüge","q3":"Die Bahn ist Meter und Fader zugleich: irgendwo ziehen, Doppelklick für 0 dB. Klicke einen Kanal an, um ihn breit zu öffnen; sein Panel-Button dockt ihn rechts an, × schließt ihn. Klicke außerhalb der Kanäle (oder Esc), um sie wieder schmal zu machen. Der Chip unter dem Fader setzt ihn in eine Fadergruppe.","q4t":"Mix-Werkzeuge","q4":"Snapshots speichert den Mix und ruft ihn mit einem Klick ab. By name gruppiert und färbt Spuren nach ihrem Namen, Cues öffnet Cue Mixes für die Kopfhörermixe. Groups setzt die Fadergruppen aus, S und M heben alle Solos und Mutes auf, ⇔ ändert die Breite der Kanalzüge und ◐ Theme und Farbe.","q5t":"Inserts, EQ und Dynamik","q5":"Jeder Insert zeigt seine Art per Farbe (EQ grün, Dynamik blau, Reverb rot, Delay gelb, Modulation lila, Sättigung orange); seine LED zeigt aktiv oder Bypass, ≡ blendet seine Regler darunter ein. Kacheln per Ziehen umsortieren. Ziehe die farbigen EQ-Punkte oder tippe Werte in die Bandkarten; Kompressoren zeigen eine geschätzte Gain-Reduction, OUT den Pegel nach den Plugins."},"it":{"help":"Guida rapida","helpBtn":"Guida","tNext":"Avanti","tBack":"Indietro","tSkip":"Salta","tDone":"Capito","zt":"Sempre a portata di mano","z":"Riapri questa guida quando ti serve con il pulsante Guida.","_name":"Italiano","langT":"Scegli la lingua della guida","langX":"Questa breve guida la userà.","q1t":"Trasporto","q1":"Torna all’inizio, salta una battuta, stop, play, registrazione e loop, con posizione e tempo. LUNA Mixer mostra il mixer di LUNA e riduce questa finestra a una barra sottile; A / B cambia diffusori insieme ad AB Monitor.","q2t":"Trova i tuoi canali","q2":"Filtra per nome (virgole per più nomi: vox, gtr), per tipo e per colore di traccia. Show all li mostra di nuovo tutti.","q3t":"I canali","q3":"La corsia è sia il meter sia il fader: trascina in qualsiasi punto, doppio clic per 0 dB. Clicca un canale per aprirlo largo; il suo pulsante pannello lo aggancia a destra e × lo chiude. Clicca fuori dai canali (o Esc) per restringerli di nuovo. Il chip sotto il fader lo mette in un gruppo di fader.","q4t":"Strumenti di mix","q4":"Snapshots salva il mix e lo richiama con un clic. By name raggruppa e colora le tracce in base al nome, Cues apre Cue Mixes per i mix in cuffia. Groups sospende i gruppi di fader, S e M tolgono tutti i solo e i mute, ⇔ cambia la larghezza dei canali e ◐ tema e colore.","q5t":"Insert, EQ e dinamica","q5":"Ogni insert mostra il suo tipo col colore (EQ verde, dinamica blu, riverbero rosso, delay giallo, modulazione viola, saturazione arancio); il LED dice se è attivo o in bypass e ≡ mostra i suoi knob sotto. Trascina le tessere per riordinarle. Trascina i punti colorati dell’EQ o scrivi nelle schede delle bande; i compressori mostrano una riduzione di guadagno stimata e OUT il livello in uscita dai plugin."},"pt":{"help":"Guia rápido","helpBtn":"Guia","tNext":"Seguinte","tBack":"Voltar","tSkip":"Saltar","tDone":"Percebi","zt":"Sempre à mão","z":"Volta a este guia quando precisares com o botão Guia.","_name":"Português","langT":"Escolhe o idioma do guia","langX":"Este guia rápido vai usá-lo.","q1t":"Transporte","q1":"Voltar ao início, saltar um compasso, parar, reproduzir, gravar e loop, com a posição e o tempo. LUNA Mixer mostra a mesa do LUNA e dobra esta janela numa barra fina; A / B troca de colunas em conjunto com o AB Monitor.","q2t":"Encontra os teus canais","q2":"Filtra por nome (vírgulas para vários: vox, gtr), por tipo e por cor da faixa. Show all volta a mostrar todos.","q3t":"As tiras","q3":"A faixa é ao mesmo tempo o medidor e o fader: arrasta em qualquer ponto, duplo clique para 0 dB. Clica num canal para o abrir largo; o botão de painel acopla-o à direita e × fecha-o. Clica fora dos canais (ou Esc) para os voltar a estreitar. A pastilha por baixo do fader põe-no num grupo de faders.","q4t":"Ferramentas de mistura","q4":"Snapshots guarda a mistura e recupera-a com um clique. By name agrupa e colore as faixas pelo nome e Cues abre o Cue Mixes para as misturas de auscultadores. Groups suspende os grupos de faders, S e M tiram todos os solos e mutes, ⇔ muda a largura das tiras e ◐ o tema e a cor.","q5t":"Inserts, EQ e dinâmica","q5":"Cada insert mostra o seu tipo pela cor (EQ verde, dinâmica azul, reverb vermelho, delay amarelo, modulação roxo, saturação laranja); o LED diz se está ativo ou em bypass e ≡ mostra os knobs por baixo. Arrasta as peças para as reordenar. Arrasta os pontos coloridos da EQ ou escreve nos cartões de banda; os compressores mostram uma redução de ganho estimada e OUT o nível à saída dos plugins."}};
  const GKEY = 'com.fedetrillo.compactmixer.';
  let glang = (() => {
    try { const v = localStorage.getItem(GKEY + 'guideLang'); if (GUIDE[v]) return v; } catch { /* not fatal */ }
    for (const l of navigator.languages ?? [navigator.language]) { const c = String(l || '').slice(0, 2).toLowerCase(); if (GUIDE[c]) return c; }
    return 'en';
  })();
  const gt = (k) => GUIDE[glang]?.[k] ?? GUIDE.en[k] ?? k;
  const paintHelp = () => { const q = document.createElement('b'); q.textContent = '?'; const sp = document.createElement('span'); sp.textContent = gt('helpBtn'); document.getElementById('help').replaceChildren(q, sp); document.getElementById('help').title = gt('help'); };
  let tour = null;
  function attachGuide() {
    paintHelp();
    tour ??= window.AddOnTour?.attach({
      button: document.getElementById('help'), key: GKEY + 'tourSeen',
      labels: () => ({ next: gt('tNext'), back: gt('tBack'), skip: gt('tSkip'), done: gt('tDone') }),
      language: {
        sel: '#help',
        list: () => Object.keys(GUIDE).map((c) => [c, GUIDE[c]._name]),
        current: () => glang,
        set: (c) => { glang = c; try { localStorage.setItem(GKEY + 'guideLang', c); } catch { /* not fatal */ } paintHelp(); },
        title: () => gt('langT'), text: () => gt('langX'),
      },
      steps: () => [
        { sel: 'header.transport', title: () => gt('q1t'), text: () => gt('q1') },
        { sel: 'header.tools', title: () => gt('q2t'), text: () => gt('q2') },
        { sel: '#strips', title: () => gt('q3t'), text: () => gt('q3') },
        { sel: '#snaps', title: () => gt('q4t'), text: () => gt('q4') },
        { sel: () => (document.querySelector('#dock .panel') ? '#dock .panel' : '#strips'), title: () => gt('q5t'), text: () => gt('q5') },
        { sel: '#help', title: () => gt('zt'), text: () => gt('z') },
      ],
    });
  }

  // ---- Start ---------------------------------------------------------------------------------
  async function connect() {
    for (;;) {
      try { luna = await Luna.connect(); break; }
      catch (e) {
        say(e instanceof Luna.NotRunning ? 'waiting for LUNA…' : String(e.message || e), !(e instanceof Luna.NotRunning));
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    Luna.bindShortcuts(luna, { onError: report });
    showVersion();
    await luna.plugins.load().catch(() => undefined);   // names and categories for loaded plugins (fact 86)
    luna.status.onChange(() => {
      if (luna.status.value === 'connected') say(session?.name.value ?? '');
      else say('reconnecting to LUNA…', true);
    });
    await luna.sessions.ready();
    luna.sessions.focused.onChange(() => void build());
    await build();
    attachGuide();
  }
  renderToolbar();
  paintHelp();
  connect();
})();
