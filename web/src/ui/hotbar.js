// Dynamic hotbar + reactions legend built from the shared MATERIALS table.
// Works for any table size (108 per docs/CHEMISTRY_ACCURATE.md) without touching index.html.
import { ui } from './bridge.js';

// Quick-slot keys 1-9 must match gameplay HOTBAR_KEYS in web/src/game/game.js.
export const HOTKEY_BY_KEY = Object.freeze({
  sand: '1', water: '2', lava: '3', stone: '4', wood: '5', fire: '6', gunpowder: '7', acid: '8', ice: '9',
});

export const FILTERS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'powder', label: 'Powders' },
  { id: 'liquid', label: 'Liquids' },
  { id: 'gas', label: 'Gases' },
  { id: 'static', label: 'Solids' },
  { id: 'energy', label: 'Energy' },
]);

const rgb = (c, a = 1) => (a >= 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a})`);
const mix = (c, t, to) => c.map((v) => Math.round(v + (to - v) * t));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function matchesFilter(m, filter) {
  if (filter === 'all') return true;
  if (filter === 'static') return m.category === 'static';
  return m.category === filter;
}

export function initHotbar(materials) {
  const bar = document.getElementById('hotbar');
  const filtersEl = document.getElementById('mat-filters');
  const searchEl = document.getElementById('mat-search');
  const countEl = document.getElementById('mat-count');
  const emptyEl = document.getElementById('hotbar-empty');
  if (!bar) return { apply() {}, state: () => ({ filter: 'all', query: '', visible: materials.length }) };

  const state = { filter: 'all', query: '' };
  const buttons = new Map();
  const frag = document.createDocumentFragment();

  for (const m of materials) {
    const hi = mix(m.color, 0.38, 255), lo = mix(m.color, 0.5, 0);
    const glow = m.emissiveStrength > 0
      ? `rgba(${m.emissive[0]},${m.emissive[1]},${m.emissive[2]},0.55)`
      : `rgba(${m.color[0]},${m.color[1]},${m.color[2]},0.28)`;
    const key = HOTKEY_BY_KEY[m.key] ?? (m.id === 0 ? 'RMB' : '');
    const tip = `${m.name} — ${m.description}${m.reaction && m.reaction !== '—' ? ' (' + m.reaction + ')' : ''}`;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'slot';
    b.dataset.material = String(m.id);
    b.dataset.category = m.category;
    b.dataset.key = m.key;
    b.title = tip;
    b.setAttribute('aria-label', `${m.name}${key ? ' (' + key + ')' : ''}`);
    b.style.cssText = `--sw:${rgb(m.color)};--sw-hi:${rgb(hi)};--sw-lo:${rgb(lo)};--sw-glow:${glow}`;
    b.innerHTML = `<span class="swatch" aria-hidden="true"></span><span class="slot-name">${esc(m.name)}</span>${key ? `<span class="slot-key">${key}</span>` : ''}`;
    buttons.set(m.id, b);
    frag.appendChild(b);
  }
  bar.replaceChildren(frag);
  ui.setMaterialButtons(buttons);

  if (filtersEl) {
    const fFrag = document.createDocumentFragment();
    for (const f of FILTERS) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (f.id === 'all' ? ' is-active' : '');
      chip.dataset.filter = f.id;
      chip.textContent = f.label;
      chip.setAttribute('aria-pressed', String(f.id === 'all'));
      chip.addEventListener('click', () => {
        state.filter = f.id;
        filtersEl.querySelectorAll('.chip').forEach((c) => {
          const on = c.dataset.filter === f.id;
          c.classList.toggle('is-active', on);
          c.setAttribute('aria-pressed', String(on));
        });
        bar.scrollLeft = 0;
        apply();
      });
      fFrag.appendChild(chip);
    }
    filtersEl.replaceChildren(fFrag);
  }

  searchEl?.addEventListener('input', () => {
    state.query = searchEl.value.trim().toLowerCase();
    bar.scrollLeft = 0;
    apply();
  });

  function apply() {
    let visible = 0;
    for (const m of materials) {
      const b = buttons.get(m.id);
      const ok = matchesFilter(m, state.filter)
        && (!state.query || m.name.toLowerCase().includes(state.query) || m.key.toLowerCase().includes(state.query));
      b.hidden = !ok;
      if (ok) visible++;
    }
    if (countEl) countEl.textContent = visible === materials.length ? `${materials.length} materials` : `${visible} of ${materials.length}`;
    if (emptyEl) emptyEl.hidden = visible > 0;
    // Keep the bridge's selected state in sync after re-filtering.
    const sel = document.querySelector('.slot.is-selected');
    if (sel) ui.setSelected(Number(sel.dataset.material));
  }

  apply();
  return { apply, state: () => ({ ...state }) };
}

// Representative reaction families for the legend. Rows whose materials are not in the
// table yet are skipped, so the legend grows automatically as the chemistry catalogue lands.
const REACTION_ROWS = [
  { in: ['fire', 'wood', 'coal', 'paper'], out: ['co2', 'steam', 'ash'], text: 'Fuel + Fire → CO₂ + Steam + Ash' },
  { in: ['fire', 'gunpowder'], out: ['nitrogen', 'co2', 'potassium_sulfide'], text: 'Gunpowder + Fire → N₂ + CO₂ + K₂S' },
  { in: ['fire', 'tnt'], out: ['nitrogen', 'steam', 'carbon_monoxide', 'ash'], text: 'TNT + Fire → N₂ + Steam + CO + Ash' },
  { in: ['fire', 'thermite'], out: ['molten_iron', 'slag'], text: 'Thermite + Fire → Molten Iron + Slag' },
  { in: ['acid', 'iron'], out: ['iron_chloride', 'hydrogen'], text: 'Acid + Iron → FeCl₂ + Hydrogen' },
  { in: ['acid', 'limestone'], out: ['calcium_chloride', 'co2', 'water'], text: 'Acid + Limestone → CaCl₂ + CO₂ + Water' },
  { in: ['acid', 'lye'], out: ['salt', 'water'], text: 'Acid + Lye → Salt + Water' },
  { in: ['hydrogen', 'oxygen', 'fire'], out: ['steam'], text: 'Hydrogen + Oxygen + Fire → Steam' },
  { in: ['fire', 'co2'], out: ['co2'], text: 'CO₂ extinguishes Fire' },
  { in: ['iron', 'water', 'oxygen'], out: ['rust'], text: 'Iron + Water + Oxygen → Rust' },
  { in: ['sodium', 'water'], out: ['lye', 'hydrogen', 'fire'], text: 'Sodium + Water → Lye + Hydrogen + Fire' },
  { in: ['salt', 'water'], out: ['brine'], text: 'Salt + Water → Brine' },
  { in: ['sugar', 'water'], out: ['syrup'], text: 'Sugar + Water → Syrup' },
  { in: ['lye', 'oil'], out: ['soap', 'water'], text: 'Lye + Oil → Soap + Water' },
  { in: ['milk', 'acid'], out: ['cheese', 'water'], text: 'Milk + Acid → Cheese + Water' },
  { in: ['vinegar', 'baking_soda'], out: ['sodium_acetate', 'co2', 'water'], text: 'Vinegar + Baking Soda → NaOAc + CO₂ + Water' },
  { in: ['cement', 'water'], out: ['concrete'], text: 'Cement + Water → Concrete' },
  { in: ['lava', 'sand'], out: ['glass'], text: 'Lava + Sand → Glass' },
  { in: ['lava', 'water'], out: ['stone', 'steam'], text: 'Lava + Water → Stone + Steam' },
  { in: ['plant', 'water'], out: ['plant'], text: 'Plant + Water → Grows' },
  { in: ['bleach', 'ammonia'], out: ['chloramine', 'lye'], text: 'Bleach + Ammonia → Chloramine + Lye' },
  { in: ['hydrogen_peroxide'], out: ['water', 'oxygen'], text: 'Hydrogen Peroxide + Heat → Water + Oxygen' },
];

export function initLegend(materials) {
  const list = document.getElementById('reactions-list');
  if (!list) return 0;
  const byKey = new Map(materials.map((m) => [m.key, m]));
  const dot = (m) => {
    const glow = m.emissiveStrength > 0 ? `rgba(${m.emissive.join(',')},0.7)` : 'transparent';
    return `<span class="dot" style="--c:${rgb(m.color)};--glow:${glow}" title="${esc(m.name)}"></span>`;
  };
  let rows = 0;
  const html = [];
  for (const r of REACTION_ROWS) {
    const ins = r.in.map((k) => byKey.get(k));
    const outs = r.out.map((k) => byKey.get(k));
    if (ins.some((m) => !m) || outs.some((m) => !m)) continue;
    rows++;
    html.push(`<div class="reaction"><span class="dots">${ins.map(dot).join('')}</span><span class="arrow">→</span><span class="result"><span class="dots">${outs.map(dot).join('')}</span>${esc(r.text)}</span></div>`);
  }
  list.innerHTML = html.join('');
  const count = document.getElementById('reaction-count');
  if (count) count.textContent = `${rows} families`;
  return rows;
}
