// Run with: node --test web/src/scene/materials.test.mjs   (or: bun test web/src/scene/materials.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MAT, MATERIALS, MATERIAL_BY_ID, CATEGORY_CODE, materialBufferFloats } from './materials.js';

const COUNT = 108;
const chemistryDoc = fileURLToPath(new URL('../../../docs/CHEMISTRY.md', import.meta.url));
const accurateDoc = fileURLToPath(new URL('../../../docs/CHEMISTRY_ACCURATE.md', import.meta.url));
const CLASS_TO_CATEGORY = { empty: 'empty', static: 'static', solid: 'static', powder: 'powder', liquid: 'liquid', 'hot liquid': 'liquid', gas: 'gas', energy: 'energy' };

function tableRows(path) {
  const rows = [];
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\|\s*(\d+)\s*\|\s*([a-z0-9_]+)\s*\|\s*([^|]+?)\s*\|\s*([a-z ]+?)\s*\|/);
    if (m) rows.push({ id: Number(m[1]), key: m[2], name: m[3], category: CLASS_TO_CATEGORY[m[4]] });
  }
  return rows;
}

test('MATERIALS has 108 entries, ids match indices, MAT has every key', () => {
  assert.equal(MATERIALS.length, COUNT);
  assert.equal(Object.keys(MAT).length, COUNT);
  const keys = new Set();
  for (let id = 0; id < COUNT; id++) {
    const m = MATERIALS[id];
    assert.equal(m.id, id, 'id matches index');
    assert.ok(!keys.has(m.key), 'duplicate key ' + m.key);
    keys.add(m.key);
    assert.equal(MAT[m.key.toUpperCase()], id, 'MAT key for ' + m.key);
    assert.equal(MATERIAL_BY_ID(id), m);
    assert.ok(m.category in CATEGORY_CODE, 'known category for ' + m.key);
    assert.equal(m.color.length, 3);
    assert.equal(m.emissive.length, 3);
    assert.ok(m.color.every((c) => Number.isFinite(c) && c >= 0 && c <= 255), 'color range ' + m.key);
    assert.ok(m.emissive.every((c) => Number.isFinite(c) && c >= 0 && c <= 255), 'emissive range ' + m.key);
    assert.ok(m.opacity >= 0 && m.opacity <= 1, 'opacity ' + m.key);
    assert.ok(m.roughness >= 0 && m.roughness <= 1, 'roughness ' + m.key);
    assert.ok(m.metalness >= 0 && m.metalness <= 1, 'metalness ' + m.key);
    assert.ok(m.density >= 0, 'density ' + m.key);
    assert.ok(m.description.length >= 8, 'description ' + m.key);
    assert.equal(typeof m.reaction, 'string');
    assert.equal(typeof m.hotkey, 'string');
  }
  assert.equal(MAT.HYDROGEN, 22);
  assert.equal(MAT.SYRUP, 95);
  assert.equal(MAT.CARBON_MONOXIDE, 96);
  assert.equal(MAT.SODIUM_CITRATE, 107);
});

test('material table matches docs/CHEMISTRY.md (0-95) and docs/CHEMISTRY_ACCURATE.md (96-107)', { skip: (!existsSync(chemistryDoc) || !existsSync(accurateDoc)) && 'chemistry docs missing' }, () => {
  const base = tableRows(chemistryDoc);
  const extra = tableRows(accurateDoc);
  assert.equal(base.length, 96);
  assert.equal(extra.length, 12);
  assert.deepEqual(extra.map((r) => r.id), [96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107]);
  for (const row of [...base, ...extra]) {
    const m = MATERIALS[row.id];
    assert.equal(m.key, row.key, 'key at ' + row.id);
    assert.equal(m.name, row.name, 'name at ' + row.id);
    assert.equal(m.category, row.category, 'category at ' + row.id + ' (' + row.key + ')');
  }
});

test('new accurate-chemistry materials have the expected physical character', () => {
  const gas = (id) => MATERIALS[id];
  for (const id of [MAT.CARBON_MONOXIDE, MAT.CHLORAMINE, MAT.HYDROGEN_CHLORIDE]) {
    assert.equal(gas(id).category, 'gas');
    assert.ok(gas(id).opacity > 0 && gas(id).opacity < 0.6, 'translucent gas ' + gas(id).key);
  }
  assert.equal(MAT.MOLTEN_IRON, 102);
  assert.equal(MATERIALS[MAT.MOLTEN_IRON].category, 'liquid');
  assert.ok(MATERIALS[MAT.MOLTEN_IRON].emissiveStrength >= 2, 'molten iron glows');
  assert.ok(MATERIALS[MAT.MOLTEN_IRON].emissive[0] > MATERIALS[MAT.MOLTEN_IRON].emissive[2], 'molten iron glows orange');
  for (const id of [97, 98, 99, 100, 101, 103, 105, 107]) assert.equal(MATERIALS[id].category, 'static');
});

test('descriptions and reactions follow docs/CHEMISTRY_ACCURATE.md (no removed stylised claims)', () => {
  const text = (id) => (MATERIALS[id].description + ' | ' + MATERIALS[id].reaction);
  const has = (id, ...parts) => { for (const s of parts) assert.ok(text(id).includes(s), `material ${id} (${MATERIALS[id].key}) should mention "${s}" in: ${text(id)}`); };
  const lacks = (id, ...parts) => { for (const s of parts) assert.ok(!text(id).toLowerCase().includes(s.toLowerCase()), `material ${id} (${MATERIALS[id].key}) must not mention "${s}" in: ${text(id)}`); };

  // Removed stylised rules (section D of the accurate spec).
  lacks(MAT.ACID, 'Sand', 'Wood', 'Plant', 'Metal', 'Paper', 'Cloth', 'Meat', 'Bread', 'Water → Water');
  assert.ok(!MATERIALS[MAT.STONE].reaction.includes('Acid'));
  for (const id of [MAT.WOOD, MAT.PLANT, MAT.METAL, MAT.PAPER, MAT.CLOTH, MAT.MEAT, MAT.BREAD]) assert.ok(!MATERIALS[id].reaction.includes('Acid'), MATERIALS[id].key + ' must not react with acid');
  assert.equal(MATERIALS[MAT.URANIUM].reaction, '—');
  lacks(MAT.URANIUM, 'radioactive', 'Water', 'Lava');
  assert.equal(MATERIALS[MAT.LEAD].reaction, '—');
  lacks(MAT.LYE, 'Soapy Water');
  assert.equal(MATERIALS[MAT.SOAPY_WATER].reaction, '—');
  lacks(MAT.SALTPETER, 'Sugar');
  lacks(MAT.BLEACH, 'Smoke');
  lacks(MAT.CHLORINE, 'Ammonia');
  assert.equal(MATERIALS[MAT.COPPER_OXIDE].reaction, '—');
  assert.equal(MATERIALS[MAT.SULFUR_DIOXIDE].reaction, '—');

  // Balanced accurate products.
  has(MAT.HYDROGEN, 'Steam'); has(MAT.METHANE, 'CO2 + Steam'); has(MAT.CARBON_MONOXIDE, 'Carbon Dioxide');
  has(MAT.ALCOHOL, 'CO2 + Steam'); has(MAT.GASOLINE, 'CO2 + Steam'); has(MAT.OIL, 'CO2 + Steam', 'Soap + Water');
  has(MAT.WAX, 'CO2 + Steam'); has(MAT.LIQUID_WAX, 'CO2 + Steam'); has(MAT.COAL, 'CO2 + Ash'); has(MAT.CHARCOAL, 'CO2 + Ash');
  has(MAT.SULFUR, 'Sulfur Dioxide'); has(MAT.MAGNESIUM, 'Magnesium Oxide');
  has(MAT.GUNPOWDER, 'Nitrogen', 'CO2', 'Potassium Sulfide');
  has(MAT.TNT, 'Nitrogen', 'Steam', 'Carbon Monoxide', 'Ash');
  has(MAT.THERMITE, 'Molten Iron', 'Slag');
  has(MAT.WOOD, 'CO2 + Steam + Ash'); has(MAT.PLASTIC, 'CO2 + Steam + Ash'); has(MAT.RUBBER, 'CO2 + Steam + Ash');
  has(MAT.SUGAR, 'Caramel', 'CO2 + Steam'); has(MAT.HONEY, 'Caramel'); has(MAT.SYRUP, 'Caramel');
  has(MAT.CO2, 'Fire → Air', 'Limestone + Water');
  has(MAT.ACID, 'Salt + Water', 'Calcium Chloride', 'Iron(II) Chloride + Hydrogen');
  has(MAT.LIMESTONE, 'Calcium Chloride + CO2 + Water'); has(MAT.QUICKLIME, 'Calcium Chloride + Water'); has(MAT.SLAKED_LIME, 'Calcium Chloride + Water', 'Limestone + Water');
  has(MAT.BLEACH, 'Chlorine + Water + Salt', 'Chloramine + Lye', 'Salt + Water + Oxygen');
  has(MAT.AMMONIA, 'Ammonium Chloride', 'Chloramine + Lye');
  has(MAT.IRON, 'Rust', 'Iron(II) Chloride + Hydrogen'); has(MAT.COPPER, 'Copper Oxide');
  has(MAT.VINEGAR, 'Sodium Acetate + CO2 + Water', 'Cheese + Water');
  has(MAT.LEMON_JUICE, 'Sodium Citrate + CO2 + Water', 'Cheese + Water');
  has(MAT.BAKING_SODA, 'Salt + CO2 + Water', 'Sodium Acetate + CO2 + Water', 'Sodium Citrate + CO2 + Water');
  has(MAT.HYDROGEN_PEROXIDE, 'Water + Oxygen', 'Salt + Water + Oxygen');
  has(MAT.SODIUM, 'Lye + Hydrogen + Fire'); has(MAT.POTASSIUM, 'Potassium Hydroxide + Hydrogen + Fire');
  has(MAT.CALCIUM, 'Slaked Lime + Hydrogen'); has(MAT.MILK, 'Cheese + Water');
  has(MAT.LYE, 'Soap + Water', 'Salt + Water'); has(MAT.POTASSIUM_HYDROXIDE, 'Soap + Water', 'Salt + Water');
  has(MAT.SODIUM_ACETATE, 'Vinegar + Salt'); has(MAT.AMMONIUM_CHLORIDE, 'Ammonia + Hydrogen Chloride');
  has(MAT.HYDROGEN_CHLORIDE, 'Acid', 'Ammonium Chloride'); has(MAT.MOLTEN_IRON, 'Iron + Steam');
  has(MAT.SNOW, 'Water', 'Ice'); has(MAT.BRINE, 'Salt + Steam'); has(MAT.EGG, 'Cooked Egg');
});

test('materialBufferFloats packs 108 x 12 floats', () => {
  const buf = materialBufferFloats();
  assert.ok(buf instanceof Float32Array);
  assert.equal(buf.length, COUNT * 12);
  for (const m of MATERIALS) {
    const o = m.id * 12;
    const near = (a, b) => Math.abs(a - b) < 1e-6; // Float32 storage
    assert.ok(near(buf[o], m.color[0] / 255));
    assert.ok(near(buf[o + 3], m.opacity));
    assert.ok(near(buf[o + 7], m.emissiveStrength));
    assert.ok(near(buf[o + 8], m.roughness));
    assert.ok(near(buf[o + 9], m.metalness));
    assert.ok(near(buf[o + 10], m.density));
    assert.equal(buf[o + 11], CATEGORY_CODE[m.category]);
  }
});
