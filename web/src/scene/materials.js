// Shared material table. IDs are fixed by docs/ABI.md (0-21), docs/CHEMISTRY.md (22-95)
// and docs/CHEMISTRY_ACCURATE.md (96-107). Descriptions and reactions follow the accurate
// chemistry spec; scene worker may tune colours/descriptions, never IDs or the exported API.
export const MAT = Object.freeze({
  AIR: 0, STONE: 1, SAND: 2, WATER: 3, LAVA: 4, STEAM: 5, ICE: 6, WOOD: 7,
  FIRE: 8, SMOKE: 9, ACID: 10, OIL: 11, PLANT: 12, SALT: 13, GLASS: 14,
  METAL: 15, GUNPOWDER: 16, ASH: 17, CRYSTAL: 18, BRINE: 19, MERCURY: 20, WALL: 21,
  HYDROGEN: 22, OXYGEN: 23, NITROGEN: 24, CO2: 25, METHANE: 26, CHLORINE: 27, AMMONIA: 28,
  ALCOHOL: 29, GASOLINE: 30, MILK: 31, HONEY: 32, SUGAR: 33, FLOUR: 34, COAL: 35,
  CHARCOAL: 36, SULFUR: 37, SALTPETER: 38, IRON: 39, COPPER: 40, GOLD: 41, LEAD: 42,
  SODIUM: 43, CALCIUM: 44, QUICKLIME: 45, SLAKED_LIME: 46, LIMESTONE: 47, RUST: 48,
  WAX: 49, LIQUID_WAX: 50, PLASTIC: 51, RUBBER: 52, PAPER: 53, CLOTH: 54, SPONGE: 55,
  WET_SPONGE: 56, SOAP: 57, SOAPY_WATER: 58, VINEGAR: 59, BAKING_SODA: 60, LEMON_JUICE: 61,
  BLEACH: 62, HYDROGEN_PEROXIDE: 63, INK: 64, TNT: 65, THERMITE: 66, MAGNESIUM: 67,
  POTASSIUM: 68, CEMENT: 69, CONCRETE: 70, CLAY: 71, BRICK: 72, MUD: 73, GRAVEL: 74,
  DIRT: 75, SEEDS: 76, LEAVES: 77, MEAT: 78, BREAD: 79, CHEESE: 80, CHOCOLATE: 81,
  BUTTER: 82, EGG: 83, COOKED_EGG: 84, SNOW: 85, OBSIDIAN: 86, BASALT: 87, PUMICE: 88,
  URANIUM: 89, LYE: 90, COPPER_OXIDE: 91, SULFUR_DIOXIDE: 92, SLAG: 93, CARAMEL: 94, SYRUP: 95,
  CARBON_MONOXIDE: 96, POTASSIUM_SULFIDE: 97, MAGNESIUM_OXIDE: 98, SODIUM_ACETATE: 99,
  CALCIUM_CHLORIDE: 100, IRON_CHLORIDE: 101, MOLTEN_IRON: 102, POTASSIUM_HYDROXIDE: 103,
  CHLORAMINE: 104, AMMONIUM_CHLORIDE: 105, HYDROGEN_CHLORIDE: 106, SODIUM_CITRATE: 107,
});

export const CATEGORY_CODE = Object.freeze({ empty: 0, static: 1, powder: 2, liquid: 3, gas: 4, energy: 5 });

const M = (id, key, name, category, color, opts = {}) => ({
  id, key, name, category,
  color,
  emissive: opts.emissive ?? [0, 0, 0],
  emissiveStrength: opts.emissiveStrength ?? 0,
  roughness: opts.roughness ?? 0.85,
  metalness: opts.metalness ?? 0,
  opacity: opts.opacity ?? 1,
  density: opts.density ?? 1,
  hotkey: opts.hotkey ?? '',
  description: opts.description ?? '',
  reaction: opts.reaction ?? '',
});

export const MATERIALS = [
  // --- 0-21: original ABI materials -------------------------------------------------
  M(0, 'air', 'Air', 'empty', [0, 0, 0], { opacity: 0, density: 0, description: 'Empty space. Right-click to erase.' }),
  M(1, 'stone', 'Stone', 'static', [92, 98, 106], { roughness: 0.92, density: 2.6, description: 'Cooled rock. Acid leaves it alone; lava can melt it slowly.', reaction: 'Lava → melts slowly' }),
  M(2, 'sand', 'Sand', 'powder', [217, 179, 108], { roughness: 0.96, density: 1.6, description: 'Falls and piles. Lava fuses it into glass.', reaction: 'Lava → Glass' }),
  M(3, 'water', 'Water', 'liquid', [47, 143, 216], { roughness: 0.08, opacity: 0.62, density: 1.0, description: 'Flows and fills. Quenches fire and lava; dissolves salt and sugar.', reaction: 'Lava → Stone + Steam · Fire → Steam · Salt → Brine · Sugar → Syrup' }),
  M(4, 'lava', 'Lava', 'liquid', [255, 90, 31], { emissive: [255, 110, 24], emissiveStrength: 3.2, roughness: 0.55, density: 2.4, description: 'Molten rock. Ignites fuel, melts ice and snow, fuses sand into glass.', reaction: 'Water → Stone + Steam · Ice/Snow → Stone + Water · Sand → Glass' }),
  M(5, 'steam', 'Steam', 'gas', [216, 230, 238], { roughness: 0.9, opacity: 0.38, density: 0.2, description: 'Rises, then condenses back into water.', reaction: 'Cold → Water' }),
  M(6, 'ice', 'Ice', 'static', [169, 217, 242], { roughness: 0.16, opacity: 0.8, density: 0.92, description: 'Freezes nearby water slowly; melts near heat.', reaction: 'Heat → Water · Water → Ice' }),
  M(7, 'wood', 'Wood', 'static', [134, 82, 42], { roughness: 0.86, density: 0.7, description: 'Burns to CO2, steam and ash. Acid does not dissolve it.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(8, 'fire', 'Fire', 'energy', [255, 176, 46], { emissive: [255, 138, 31], emissiveStrength: 4.5, roughness: 0.5, density: 0.1, description: 'Ignites fuel, needs air, dies in water and CO2.', reaction: 'Fuel → CO2 + Steam · Water → Steam · CO2 → Air' }),
  M(9, 'smoke', 'Smoke', 'gas', [58, 58, 62], { roughness: 0.95, opacity: 0.55, density: 0.15, description: 'Rises and fades away.', reaction: '—' }),
  M(10, 'acid', 'Acid', 'liquid', [156, 255, 46], { emissive: [111, 220, 31], emissiveStrength: 0.7, roughness: 0.12, opacity: 0.72, density: 1.15, description: 'Hydrochloric acid. Attacks iron, lime and carbonates; neutralised by bases.', reaction: 'Lye → Salt + Water · Limestone → Calcium Chloride + CO2 + Water · Iron → Iron(II) Chloride + Hydrogen' }),
  M(11, 'oil', 'Oil', 'liquid', [59, 42, 30], { roughness: 0.22, opacity: 0.86, density: 0.78, description: 'Floats on water and burns to CO2 and steam. + lye → soap.', reaction: 'Fire → CO2 + Steam · Lye → Soap + Water' }),
  M(12, 'plant', 'Plant', 'static', [63, 155, 58], { roughness: 0.82, density: 0.5, description: 'Grows through water; burns to CO2, steam and ash.', reaction: 'Water → Plant · Fire → CO2 + Steam + Ash' }),
  M(13, 'salt', 'Salt', 'powder', [242, 239, 230], { roughness: 0.9, density: 1.4, description: 'Dissolves into brine; brine boils dry back to salt.', reaction: 'Water → Brine' }),
  M(14, 'glass', 'Glass', 'static', [191, 230, 242], { roughness: 0.06, opacity: 0.28, density: 2.5, description: 'Transparent tank wall. Made when lava fuses sand.', reaction: '—' }),
  M(15, 'metal', 'Metal', 'static', [190, 158, 100], { roughness: 0.24, metalness: 0.92, density: 7.8, description: 'Generic metal. Acid leaves it alone; lava can melt it.', reaction: 'Lava → melts (physical)' }),
  M(16, 'gunpowder', 'Gunpowder', 'powder', [43, 43, 47], { roughness: 0.96, density: 1.2, description: 'Explodes with fire into nitrogen, CO2 and potassium sulfide.', reaction: 'Fire → Nitrogen + CO2 + Potassium Sulfide' }),
  M(17, 'ash', 'Ash', 'powder', [138, 133, 128], { roughness: 0.96, density: 0.9, description: 'Mineral residue left after fuel burns. Inert.', reaction: '—' }),
  M(18, 'crystal', 'Crystal', 'static', [127, 231, 255], { emissive: [63, 191, 255], emissiveStrength: 2.4, roughness: 0.1, density: 2.2, description: 'Glows in the dark and grows slowly through water.', reaction: 'Water → Crystal' }),
  M(19, 'brine', 'Brine', 'liquid', [74, 155, 181], { roughness: 0.1, opacity: 0.66, density: 1.12, description: 'Salt water. Heat boils it down to salt and steam.', reaction: 'Heat → Salt + Steam' }),
  M(20, 'mercury', 'Mercury', 'liquid', [201, 206, 214], { roughness: 0.04, metalness: 0.96, density: 13.5, description: 'Heavy liquid metal. Sinks through everything; inert.', reaction: '—' }),
  M(21, 'wall', 'Wall', 'static', [42, 45, 51], { roughness: 0.8, density: 99, description: 'Indestructible frame. Nothing reacts with it.', reaction: '—' }),

  // --- 22-95: chemistry catalogue (docs/CHEMISTRY.md, reactions per CHEMISTRY_ACCURATE.md) ---
  // Gases (22-28, 92)
  M(22, 'hydrogen', 'Hydrogen', 'gas', [214, 232, 255], { roughness: 0.9, opacity: 0.22, density: 0.07, description: 'Flammable gas. Burns with fire to steam; explodes with oxygen.', reaction: 'Fire → Steam · Oxygen + Fire → Explosion' }),
  M(23, 'oxygen', 'Oxygen', 'gas', [150, 205, 255], { roughness: 0.9, opacity: 0.26, density: 0.25, description: 'Supports fire and makes hydrogen explosions stronger.', reaction: 'Fire → stronger Fire · Hydrogen + Fire → Explosion' }),
  M(24, 'nitrogen', 'Nitrogen', 'gas', [196, 208, 224], { roughness: 0.95, opacity: 0.2, density: 0.22, description: 'Inert gas that only drifts and rises.', reaction: '—' }),
  M(25, 'co2', 'Carbon Dioxide', 'gas', [170, 184, 196], { roughness: 0.95, opacity: 0.34, density: 0.35, description: 'Heavy gas that sinks and smothers fire. + slaked lime → limestone.', reaction: 'Fire → Air · Slaked Lime → Limestone + Water' }),
  M(26, 'methane', 'Methane', 'gas', [188, 214, 168], { roughness: 0.9, opacity: 0.24, density: 0.13, description: 'Flammable gas. Burns to CO2 and steam.', reaction: 'Fire → CO2 + Steam' }),
  M(27, 'chlorine', 'Chlorine', 'gas', [196, 222, 86], { roughness: 0.9, opacity: 0.42, density: 0.5, description: 'Toxic yellow-green gas. + hydrogen → HCl; + sodium → salt.', reaction: 'Hydrogen + Fire → Hydrogen Chloride · Sodium → Salt' }),
  M(28, 'ammonia', 'Ammonia', 'gas', [204, 214, 232], { roughness: 0.9, opacity: 0.3, density: 0.14, description: 'Alkaline gas. + acid or HCl gas → ammonium chloride; + bleach → chloramine.', reaction: 'Acid → Ammonium Chloride · Bleach → Chloramine + Lye' }),

  // Flammable and food liquids (29-32, 58-64, 83, 95)
  M(29, 'alcohol', 'Alcohol', 'liquid', [214, 232, 240], { roughness: 0.06, opacity: 0.42, density: 0.79, description: 'Clear flammable liquid. Burns to CO2 and steam.', reaction: 'Fire → CO2 + Steam' }),
  M(30, 'gasoline', 'Gasoline', 'liquid', [226, 186, 92], { roughness: 0.12, opacity: 0.72, density: 0.74, description: 'Very flammable fuel. Burns to CO2 and steam.', reaction: 'Fire → CO2 + Steam' }),
  M(31, 'milk', 'Milk', 'liquid', [244, 240, 228], { roughness: 0.3, opacity: 0.94, density: 1.03, description: 'White liquid. Curdles into cheese and water with acid.', reaction: 'Acid/Vinegar/Lemon → Cheese + Water' }),
  M(32, 'honey', 'Honey', 'liquid', [226, 152, 32], { roughness: 0.25, opacity: 0.9, density: 1.42, description: 'Thick golden liquid. + water → syrup; heat → caramel.', reaction: 'Water → Syrup · Heat → Caramel + Steam' }),

  // Powders and carbon fuels (33-38, 48, 60, 66, 69, 71, 74-76, 85)
  M(33, 'sugar', 'Sugar', 'powder', [246, 242, 236], { roughness: 0.8, density: 1.59, description: 'Sweet crystals. + water → syrup; heat → caramel; burns.', reaction: 'Water → Syrup · Heat → Caramel + Steam · Fire → CO2 + Steam' }),
  M(34, 'flour', 'Flour', 'powder', [236, 226, 204], { roughness: 0.97, density: 0.6, description: 'Fine dust. A spark sets off a fast dust explosion.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(35, 'coal', 'Coal', 'static', [38, 38, 42], { roughness: 0.9, density: 1.4, description: 'Black rock that burns to CO2 and ash.', reaction: 'Fire → CO2 + Ash' }),
  M(36, 'charcoal', 'Charcoal', 'static', [52, 48, 46], { roughness: 0.95, density: 0.5, description: 'Light porous carbon. Burns to CO2 and ash.', reaction: 'Fire → CO2 + Ash' }),
  M(37, 'sulfur', 'Sulfur', 'powder', [236, 214, 62], { roughness: 0.85, density: 2.07, description: 'Yellow powder. Burns to toxic sulfur dioxide.', reaction: 'Fire → Sulfur Dioxide' }),
  M(38, 'saltpeter', 'Saltpeter', 'powder', [232, 228, 214], { roughness: 0.9, density: 2.1, description: 'Potassium nitrate oxidizer (KNO3). Inert alone; a component of gunpowder.', reaction: '-' }),

  // Metals and minerals (39-48, 86-89, 91, 93)
  M(39, 'iron', 'Iron', 'static', [132, 136, 142], { roughness: 0.42, metalness: 0.85, density: 7.87, description: 'Grey metal. Rusts with water and air; acid frees hydrogen.', reaction: 'Water + Oxygen → Rust · Acid → Iron(II) Chloride + Hydrogen' }),
  M(40, 'copper', 'Copper', 'static', [196, 112, 62], { roughness: 0.3, metalness: 0.9, density: 8.96, description: 'Warm metal. + oxygen + heat → copper oxide.', reaction: 'Oxygen + Heat → Copper Oxide' }),
  M(41, 'gold', 'Gold', 'static', [242, 196, 72], { roughness: 0.18, metalness: 0.98, density: 19.3, description: 'Precious metal. Nothing reacts with it.', reaction: '—' }),
  M(42, 'lead', 'Lead', 'static', [104, 108, 120], { roughness: 0.45, metalness: 0.8, density: 11.34, description: 'Heavy soft metal. Inert to acid and lava.', reaction: '—' }),
  M(43, 'sodium', 'Sodium', 'static', [222, 222, 228], { roughness: 0.35, metalness: 0.75, density: 0.97, description: 'Soft metal that erupts in water: lye, hydrogen and fire.', reaction: 'Water → Lye + Hydrogen + Fire' }),
  M(44, 'calcium', 'Calcium', 'static', [206, 204, 196], { roughness: 0.5, metalness: 0.5, density: 1.55, description: 'Reacts with water to make slaked lime and hydrogen.', reaction: 'Water → Slaked Lime + Hydrogen' }),
  M(45, 'quicklime', 'Quicklime', 'static', [232, 228, 216], { roughness: 0.92, density: 3.34, description: 'Caustic white solid. + water → slaked lime and heat; + acid → calcium chloride.', reaction: 'Water → Slaked Lime + Fire · Acid → Calcium Chloride + Water' }),
  M(46, 'slaked_lime', 'Slaked Lime', 'static', [238, 236, 226], { roughness: 0.95, density: 2.21, description: 'White solid. + CO2 → limestone + water; + acid → calcium chloride.', reaction: 'CO2 → Limestone + Water · Acid → Calcium Chloride + Water' }),
  M(47, 'limestone', 'Limestone', 'static', [198, 190, 168], { roughness: 0.9, density: 2.7, description: 'Pale sedimentary rock. Acid fizzes it into calcium chloride, CO2 and water.', reaction: 'Acid → Calcium Chloride + CO2 + Water' }),
  M(48, 'rust', 'Rust', 'powder', [154, 78, 38], { roughness: 0.95, density: 5.24, description: 'Flaky orange iron oxide. Inert.', reaction: '—' }),

  // Waxes, polymers, paper, cloth, sponge, soap (49-58)
  M(49, 'wax', 'Wax', 'static', [240, 226, 190], { roughness: 0.55, density: 0.9, description: 'Solid wax. Melts near heat and burns to CO2 and steam.', reaction: 'Heat → Liquid Wax · Fire → CO2 + Steam' }),
  M(50, 'liquid_wax', 'Liquid Wax', 'liquid', [246, 222, 164], { roughness: 0.2, opacity: 0.88, density: 0.86, description: 'Molten wax. Cools back to solid; burns to CO2 and steam.', reaction: 'Cold → Wax · Fire → CO2 + Steam' }),
  M(51, 'plastic', 'Plastic', 'static', [64, 132, 196], { roughness: 0.35, density: 1.2, description: 'Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(52, 'rubber', 'Rubber', 'static', [40, 40, 44], { roughness: 0.9, density: 1.1, description: 'Black rubber. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(53, 'paper', 'Paper', 'static', [236, 230, 212], { roughness: 0.9, density: 0.8, description: 'Thin sheets. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(54, 'cloth', 'Cloth', 'static', [164, 92, 96], { roughness: 0.95, density: 0.6, description: 'Woven fabric. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(55, 'sponge', 'Sponge', 'static', [236, 208, 112], { roughness: 0.98, density: 0.3, description: 'Porous and dry. Soaks up water.', reaction: 'Water → Wet Sponge' }),
  M(56, 'wet_sponge', 'Wet Sponge', 'static', [196, 170, 96], { roughness: 0.9, density: 0.9, description: 'Soaked sponge. Heat dries it back to sponge and steam.', reaction: 'Heat → Sponge + Steam' }),
  M(57, 'soap', 'Soap', 'static', [244, 238, 222], { roughness: 0.5, density: 1.0, description: 'Slippery bar. Dissolves into soapy water.', reaction: 'Water → Soapy Water' }),
  M(58, 'soapy_water', 'Soapy Water', 'liquid', [122, 196, 214], { roughness: 0.1, opacity: 0.6, density: 0.98, description: 'Water with dissolved soap. Emulsifies oil without destroying it.', reaction: '—' }),

  // Kitchen acids and bases (59-64)
  M(59, 'vinegar', 'Vinegar', 'liquid', [226, 216, 170], { roughness: 0.08, opacity: 0.55, density: 1.01, description: 'Mild acetic acid. + baking soda → sodium acetate, CO2 and water; curdles milk.', reaction: 'Baking Soda → Sodium Acetate + CO2 + Water · Milk → Cheese + Water' }),
  M(60, 'baking_soda', 'Baking Soda', 'powder', [244, 244, 240], { roughness: 0.95, density: 2.2, description: 'White powder. Fizzes with acid, vinegar or lemon into CO2 and water.', reaction: 'Acid → Salt + CO2 + Water · Vinegar → Sodium Acetate + CO2 + Water · Lemon → Sodium Citrate + CO2 + Water' }),
  M(61, 'lemon_juice', 'Lemon Juice', 'liquid', [242, 226, 96], { roughness: 0.08, opacity: 0.62, density: 1.02, description: 'Citrus acid. + baking soda → sodium citrate, CO2 and water; curdles milk.', reaction: 'Baking Soda → Sodium Citrate + CO2 + Water · Milk → Cheese + Water' }),
  M(62, 'bleach', 'Bleach', 'liquid', [214, 240, 232], { roughness: 0.08, opacity: 0.5, density: 1.1, description: 'Pale liquid. + acid → chlorine; + ammonia → chloramine; + H2O2 → oxygen.', reaction: 'Acid → Chlorine + Water + Salt · Ammonia → Chloramine + Lye · Hydrogen Peroxide → Salt + Water + Oxygen' }),
  M(63, 'hydrogen_peroxide', 'Hydrogen Peroxide', 'liquid', [196, 228, 244], { roughness: 0.08, opacity: 0.45, density: 1.13, description: 'Clear liquid. Heat makes it fizz into water and oxygen; + bleach → oxygen.', reaction: 'Heat → Water + Oxygen · Bleach → Salt + Water + Oxygen' }),
  M(64, 'ink', 'Ink', 'liquid', [26, 30, 58], { roughness: 0.1, opacity: 0.9, density: 1.05, description: 'Dark liquid that tints water.', reaction: 'Water → mixes (physical)' }),

  // Explosives and reactive metals (65-68, 89)
  M(65, 'tnt', 'TNT', 'static', [196, 62, 48], { roughness: 0.6, density: 1.65, description: 'Blasting charge. Fire sets off a huge explosion: nitrogen, steam, CO and ash.', reaction: 'Fire → Nitrogen + Steam + Carbon Monoxide + Ash' }),
  M(66, 'thermite', 'Thermite', 'powder', [122, 86, 66], { roughness: 0.9, density: 3.5, description: 'Metal powder. Burns white-hot into molten iron and slag.', reaction: 'Fire → Molten Iron + Slag' }),
  M(67, 'magnesium', 'Magnesium', 'static', [206, 210, 216], { roughness: 0.4, metalness: 0.7, density: 1.74, description: 'Light metal that burns with a blinding white flame into white ash.', reaction: 'Fire → Magnesium Oxide + Fire' }),
  M(68, 'potassium', 'Potassium', 'static', [212, 206, 198], { roughness: 0.4, metalness: 0.6, density: 0.86, description: 'Soft metal. Erupts in water: potassium hydroxide, hydrogen and fire.', reaction: 'Water → Potassium Hydroxide + Hydrogen + Fire' }),

  // Building and earth materials (69-76, 85-88, 93)
  M(69, 'cement', 'Cement', 'powder', [166, 164, 158], { roughness: 0.97, density: 1.44, description: 'Grey powder. Sets hard into concrete with water.', reaction: 'Water → Concrete' }),
  M(70, 'concrete', 'Concrete', 'static', [150, 150, 146], { roughness: 0.92, density: 2.4, description: 'Hard set stone mix. Inert.', reaction: '—' }),
  M(71, 'clay', 'Clay', 'powder', [178, 108, 74], { roughness: 0.9, density: 1.8, description: 'Sticky earth. + water → mud; fire bakes it into brick.', reaction: 'Water → Mud · Fire → Brick' }),
  M(72, 'brick', 'Brick', 'static', [164, 74, 54], { roughness: 0.9, density: 1.9, description: 'Fired clay block. Inert.', reaction: '—' }),
  M(73, 'mud', 'Mud', 'liquid', [104, 74, 52], { roughness: 0.7, opacity: 0.96, density: 1.6, description: 'Thick wet earth. Heat dries it back to clay and steam.', reaction: 'Heat → Clay + Steam' }),
  M(74, 'gravel', 'Gravel', 'powder', [136, 132, 126], { roughness: 0.95, density: 2.2, description: 'Small stones. Falls and piles up.', reaction: '—' }),
  M(75, 'dirt', 'Dirt', 'powder', [98, 72, 48], { roughness: 0.98, density: 1.3, description: 'Dark soil. With seeds and water it sprouts plants.', reaction: 'Seeds + Water → Plant' }),
  M(76, 'seeds', 'Seeds', 'powder', [176, 146, 84], { roughness: 0.9, density: 0.9, description: 'Sprouts into a plant in wet dirt.', reaction: 'Dirt + Water → Plant' }),

  // Food and organics (77-84, 94-95)
  M(77, 'leaves', 'Leaves', 'static', [78, 142, 52], { roughness: 0.88, density: 0.4, description: 'Dry foliage. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(78, 'meat', 'Meat', 'static', [186, 86, 82], { roughness: 0.6, density: 1.05, description: 'Raw meat. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(79, 'bread', 'Bread', 'static', [196, 146, 82], { roughness: 0.85, density: 0.5, description: 'Baked loaf. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(80, 'cheese', 'Cheese', 'static', [242, 202, 92], { roughness: 0.6, density: 1.1, description: 'Curdled milk solid. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(81, 'chocolate', 'Chocolate', 'static', [98, 58, 38], { roughness: 0.5, density: 1.3, description: 'Sweet dark block. Softens and burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(82, 'butter', 'Butter', 'static', [246, 226, 148], { roughness: 0.45, density: 0.91, description: 'Rich yellow fat. Melts and burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(83, 'egg', 'Egg', 'liquid', [244, 232, 196], { roughness: 0.3, opacity: 0.95, density: 1.03, description: 'Raw egg. Heat turns it into cooked egg.', reaction: 'Heat → Cooked Egg' }),
  M(84, 'cooked_egg', 'Cooked Egg', 'static', [242, 226, 176], { roughness: 0.7, density: 1.05, description: 'Set egg white and yolk. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),

  // Snow, volcanic rock, radioactive and industrial (85-93)
  M(85, 'snow', 'Snow', 'powder', [236, 244, 252], { roughness: 0.7, opacity: 0.92, density: 0.3, description: 'Soft white flakes. Melts near heat; packs into ice in water.', reaction: 'Heat → Water · Water → Ice' }),
  M(86, 'obsidian', 'Obsidian', 'static', [30, 28, 40], { roughness: 0.12, density: 2.6, description: 'Glossy black volcanic glass. Inert.', reaction: '—' }),
  M(87, 'basalt', 'Basalt', 'static', [62, 64, 70], { roughness: 0.9, density: 3.0, description: 'Dark cooled lava rock. Inert.', reaction: '—' }),
  M(88, 'pumice', 'Pumice', 'static', [168, 164, 158], { roughness: 0.98, density: 0.6, description: 'Light porous volcanic rock. Inert.', reaction: '—' }),
  M(89, 'uranium', 'Uranium', 'static', [122, 196, 72], { emissive: [96, 220, 60], emissiveStrength: 1.2, roughness: 0.35, metalness: 0.6, density: 19.1, description: 'Dense heavy metal. Chemically inert in the sandbox.', reaction: '—' }),
  M(90, 'lye', 'Lye', 'static', [240, 240, 236], { roughness: 0.8, density: 2.13, description: 'Caustic white solid (NaOH). + oil → soap + water; + acid → salt + water.', reaction: 'Oil → Soap + Water · Acid → Salt + Water' }),
  M(91, 'copper_oxide', 'Copper Oxide', 'static', [42, 40, 44], { roughness: 0.8, density: 6.3, description: 'Black crust formed when copper oxidises. Inert.', reaction: '—' }),
  M(92, 'sulfur_dioxide', 'Sulfur Dioxide', 'gas', [226, 220, 128], { roughness: 0.9, opacity: 0.4, density: 0.6, description: 'Toxic yellow gas from burning sulfur. Currently inert.', reaction: '—' }),
  M(93, 'slag', 'Slag', 'static', [78, 70, 66], { roughness: 0.95, density: 2.9, description: 'Glassy waste from thermite and smelting. Inert.', reaction: '—' }),

  // Caramel and syrup (94-95)
  M(94, 'caramel', 'Caramel', 'static', [176, 98, 34], { roughness: 0.35, density: 1.3, description: 'Browned sugar. Burns to CO2, steam and ash.', reaction: 'Fire → CO2 + Steam + Ash' }),
  M(95, 'syrup', 'Syrup', 'liquid', [206, 132, 40], { roughness: 0.2, opacity: 0.9, density: 1.35, description: 'Thick sugar syrup. Heat turns it to caramel and steam; burns.', reaction: 'Heat → Caramel + Steam · Fire → CO2 + Steam + Ash' }),

  // --- 96-107: accurate-chemistry products (docs/CHEMISTRY_ACCURATE.md) --------------
  // Array order must stay ID order: MATERIALS[id] is indexed by id.
  M(96, 'carbon_monoxide', 'Carbon Monoxide', 'gas', [186, 200, 214], { roughness: 0.9, opacity: 0.24, density: 0.97, description: 'Toxic, flammable gas (CO). Burns to carbon dioxide.', reaction: 'Fire → Carbon Dioxide' }),
  M(97, 'potassium_sulfide', 'Potassium Sulfide', 'static', [196, 178, 118], { roughness: 0.85, density: 1.8, description: 'Pale gunpowder residue (K2S). Inert.', reaction: '—' }),
  M(98, 'magnesium_oxide', 'Magnesium Oxide', 'static', [244, 244, 240], { roughness: 0.95, density: 3.58, description: 'White ash left when magnesium burns (MgO). Inert.', reaction: '—' }),
  M(99, 'sodium_acetate', 'Sodium Acetate', 'static', [238, 240, 244], { roughness: 0.6, density: 1.53, description: 'White salt from vinegar and baking soda. + acid → vinegar + salt.', reaction: 'Acid → Vinegar + Salt' }),
  M(100, 'calcium_chloride', 'Calcium Chloride', 'static', [232, 236, 238], { roughness: 0.7, density: 2.15, description: 'White salt from acid on lime or limestone (CaCl2). Inert.', reaction: '—' }),
  M(101, 'iron_chloride', 'Iron(II) Chloride', 'static', [150, 178, 150], { roughness: 0.75, density: 3.16, description: 'Pale green salt from iron and acid (FeCl2). Inert.', reaction: '—' }),
  M(102, 'molten_iron', 'Molten Iron', 'liquid', [255, 150, 60], { emissive: [255, 120, 30], emissiveStrength: 3.0, roughness: 0.4, metalness: 0.5, density: 7.0, description: 'White-hot liquid iron (Fe). Cools to iron on water, ice or snow.', reaction: 'Water/Ice/Snow → Iron + Steam' }),
  M(103, 'potassium_hydroxide', 'Potassium Hydroxide', 'static', [242, 242, 238], { roughness: 0.8, density: 2.04, description: 'Caustic white solid (KOH). + oil → soap + water; + acid → salt + water.', reaction: 'Oil → Soap + Water · Acid → Salt + Water' }),
  M(104, 'chloramine', 'Chloramine', 'gas', [214, 226, 150], { roughness: 0.9, opacity: 0.36, density: 0.88, description: 'Toxic gas from bleach and ammonia (NH2Cl).', reaction: '—' }),
  M(105, 'ammonium_chloride', 'Ammonium Chloride', 'static', [246, 246, 244], { roughness: 0.9, density: 1.53, description: 'White salt from ammonia and acid (NH4Cl). Heat splits it back.', reaction: 'Heat → Ammonia + Hydrogen Chloride' }),
  M(106, 'hydrogen_chloride', 'Hydrogen Chloride', 'gas', [200, 228, 190], { roughness: 0.9, opacity: 0.3, density: 1.27, description: 'Acidic gas (HCl). Dissolves in water to acid; + ammonia → white salt.', reaction: 'Water → Acid · Ammonia → Ammonium Chloride' }),
  M(107, 'sodium_citrate', 'Sodium Citrate', 'static', [244, 240, 228], { roughness: 0.7, density: 1.7, description: 'White salt from lemon juice and baking soda. Inert.', reaction: '—' }),
];

export const MATERIAL_BY_ID = (id) => MATERIALS[id] ?? MATERIALS[0];

export function materialBufferFloats(materials = MATERIALS) {
  const out = new Float32Array(materials.length * 12);
  for (const m of materials) {
    const o = m.id * 12;
    out[o + 0] = m.color[0] / 255; out[o + 1] = m.color[1] / 255; out[o + 2] = m.color[2] / 255; out[o + 3] = m.opacity;
    out[o + 4] = m.emissive[0] / 255; out[o + 5] = m.emissive[1] / 255; out[o + 6] = m.emissive[2] / 255; out[o + 7] = m.emissiveStrength;
    out[o + 8] = m.roughness; out[o + 9] = m.metalness; out[o + 10] = m.density; out[o + 11] = CATEGORY_CODE[m.category] ?? 0;
  }
  return out;
}
