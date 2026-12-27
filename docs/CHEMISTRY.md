# Elemental Sandbox 3D — Chemistry Catalogue

Game chemistry is stylised for a real-time 3D cellular automaton: it is inspired by real reactions, not a lab simulator. IDs 0–21 are fixed by the original ABI. IDs 22–95 are appended here and are also fixed. The simulation, material table, renderer and UI must all agree on these IDs.

## Materials (96 total)

| id | key | name | class | notes |
|---:|---|---|---|---|
| 0 | air | Air | empty | erase target |
| 1 | stone | Stone | static | acid dissolves; lava melts slowly |
| 2 | sand | Sand | powder | lava → glass |
| 3 | water | Water | liquid | quenches fire/lava; dissolves salt/sugar |
| 4 | lava | Lava | hot liquid | ignites fuel, melts ice/metal/lead, cools on water |
| 5 | steam | Steam | gas | condenses to water |
| 6 | ice | Ice | static | freezes water slowly; melts near heat |
| 7 | wood | Wood | static | burns; acid dissolves |
| 8 | fire | Fire | energy | ignites fuel; dies in water/CO2 |
| 9 | smoke | Smoke | gas | rises, fades |
| 10 | acid | Acid | liquid | dissolves stone/wood/plant/metal/sand/limestone/paper/cloth/meat/bread; neutralised by water/bases |
| 11 | oil | Oil | liquid | floats on water; burns; + lye → soap |
| 12 | plant | Plant | static | grows in water; burns; acid dissolves |
| 13 | salt | Salt | powder | water → brine |
| 14 | glass | Glass | static | transparent tank wall |
| 15 | metal | Metal | static | acid dissolves; lava melts |
| 16 | gunpowder | Gunpowder | powder | fire → explosion |
| 17 | ash | Ash | powder | inert |
| 18 | crystal | Crystal | static | glows; grows in water |
| 19 | brine | Brine | liquid | boils to salt + steam |
| 20 | mercury | Mercury | liquid | heaviest liquid; inert |
| 21 | wall | Wall | static | indestructible |
| 22 | hydrogen | Hydrogen | gas | flammable/explosive; + oxygen + fire → explosion |
| 23 | oxygen | Oxygen | gas | supports fire; + hydrogen + fire → explosion |
| 24 | nitrogen | Nitrogen | gas | inert |
| 25 | co2 | Carbon Dioxide | gas | extinguishes fire; + slaked lime → limestone |
| 26 | methane | Methane | gas | flammable; burns to CO2 + steam |
| 27 | chlorine | Chlorine | gas | toxic; + hydrogen → acid; + sodium → salt; + ammonia → toxic smoke |
| 28 | ammonia | Ammonia | gas | alkaline; + acid → water + smoke; + bleach → toxic smoke |
| 29 | alcohol | Alcohol | liquid | flammable |
| 30 | gasoline | Gasoline | liquid | very flammable |
| 31 | milk | Milk | liquid | + acid → cheese + water |
| 32 | honey | Honey | liquid | viscous; flammable; + water → syrup |
| 33 | sugar | Sugar | powder | + water → syrup; + saltpeter + fire → smoke + CO2; burns |
| 34 | flour | Flour | powder | explosive dust; burns |
| 35 | coal | Coal | solid | burns to ash + CO2 + smoke |
| 36 | charcoal | Charcoal | solid | burns to ash + CO2 |
| 37 | sulfur | Sulfur | powder | burns to sulfur dioxide; + iron → slag (iron sulfide) |
| 38 | saltpeter | Saltpeter | powder | oxidizer; + fire → oxygen + smoke |
| 39 | iron | Iron | solid | + water + oxygen → rust; + acid → hydrogen + rust |
| 40 | copper | Copper | solid | + oxygen + water → copper oxide; + acid → hydrogen + smoke |
| 41 | gold | Gold | solid | inert |
| 42 | lead | Lead | solid | melts in lava; + acid → hydrogen + smoke |
| 43 | sodium | Sodium | solid | + water → lye + hydrogen + fire (violent) |
| 44 | calcium | Calcium | solid | + water → slaked lime + hydrogen |
| 45 | quicklime | Quicklime | solid | + water → slaked lime + fire |
| 46 | slaked_lime | Slaked Lime | solid | + CO2 → limestone |
| 47 | limestone | Limestone | solid | + acid → CO2 + water |
| 48 | rust | Rust | powder | inert |
| 49 | wax | Wax | solid | heat → liquid wax; burns |
| 50 | liquid_wax | Liquid Wax | liquid | cools to wax; burns |
| 51 | plastic | Plastic | solid | burns to toxic smoke + ash |
| 52 | rubber | Rubber | solid | burns to smoke + ash |
| 53 | paper | Paper | solid | burns to ash + smoke; acid dissolves |
| 54 | cloth | Cloth | solid | burns to ash + smoke; acid dissolves |
| 55 | sponge | Sponge | solid | + water → wet sponge |
| 56 | wet_sponge | Wet Sponge | solid | heat → sponge + steam |
| 57 | soap | Soap | solid | + water → soapy water |
| 58 | soapy_water | Soapy Water | liquid | + oil → water + soapy water (cleans) |
| 59 | vinegar | Vinegar | liquid | acid; + baking soda → CO2 + water |
| 60 | baking_soda | Baking Soda | powder | + acid/vinegar/lemon → CO2 + water |
| 61 | lemon_juice | Lemon Juice | liquid | acid; + baking soda → CO2 + water |
| 62 | bleach | Bleach | liquid | + acid → chlorine + water; + ammonia → toxic smoke |
| 63 | hydrogen_peroxide | Hydrogen Peroxide | liquid | decomposes to water + oxygen near heat |
| 64 | ink | Ink | liquid | dark liquid; mixes with water |
| 65 | tnt | TNT | solid | fire → large explosion |
| 66 | thermite | Thermite | powder | fire → lava + iron + slag |
| 67 | magnesium | Magnesium | solid | fire → bright fire + ash |
| 68 | potassium | Potassium | solid | + water → lye + hydrogen + fire (violent) |
| 69 | cement | Cement | powder | + water → concrete |
| 70 | concrete | Concrete | solid | inert |
| 71 | clay | Clay | powder | + water → mud; + fire → brick |
| 72 | brick | Brick | solid | inert |
| 73 | mud | Mud | liquid | heat → clay |
| 74 | gravel | Gravel | powder | falls, piles |
| 75 | dirt | Dirt | powder | falls; + seeds + water → plant |
| 76 | seeds | Seeds | powder | + dirt + water → plant |
| 77 | leaves | Leaves | solid | burn to ash + smoke |
| 78 | meat | Meat | solid | burns; acid dissolves |
| 79 | bread | Bread | solid | burns; acid dissolves |
| 80 | cheese | Cheese | solid | burns; melts near heat (becomes liquid wax-like? use fire/ash only) |
| 81 | chocolate | Chocolate | solid | burns; softens near heat |
| 82 | butter | Butter | solid | burns; melts near heat |
| 83 | egg | Egg | liquid | heat → cooked egg |
| 84 | cooked_egg | Cooked Egg | solid | burns |
| 85 | snow | Snow | powder | heat → water; + water → ice slowly |
| 86 | obsidian | Obsidian | solid | inert |
| 87 | basalt | Basalt | solid | inert |
| 88 | pumice | Pumice | solid | inert, light |
| 89 | uranium | Uranium | solid | radioactive: + water → steam + fire; slowly decays to lead in lava |
| 90 | lye | Lye | solid | + water → soapy water; + oil → soap; + acid → salt + water |
| 91 | copper_oxide | Copper Oxide | solid | + acid → water + smoke |
| 92 | sulfur_dioxide | Sulfur Dioxide | gas | toxic; + water → acid |
| 93 | slag | Slag | solid | inert |
| 94 | caramel | Caramel | solid | burns to ash |
| 95 | syrup | Syrup | liquid | heat → caramel + smoke; burns |

## Reaction families (minimum to implement)

**Combustion / explosions**
- Fire + Wood / Coal / Charcoal / Paper / Cloth / Leaves / Plastic / Rubber / Meat / Bread / Cheese / Chocolate / Butter / CookedEgg / Caramel / Wax / LiquidWax / Oil / Alcohol / Gasoline / Honey / Syrup / Plant / Flour → Fire + (Ash and/or Smoke and/or CO2). Plastic/Rubber → toxic Smoke + Ash.
- Fire + Gunpowder → explosion (radius 2–3). Fire + TNT → larger explosion (radius 4–5). Fire + Thermite → Lava + Iron + Slag. Fire + Magnesium → bright Fire + Ash.
- Fire + Hydrogen → Fire + Steam (small explosion). Fire + Hydrogen + Oxygen (any adjacent) → explosion (Steam). Fire + Methane → Fire + CO2 + Steam. Fire + Oxygen → Fire (longer life). Fire + CO2 → CO2 + Air (extinguish).
- Fire + Sugar + Saltpeter (adjacent) → Smoke + CO2 (smoke bomb). Fire + Saltpeter → Oxygen + Smoke.
- Fire + Sulfur → SulfurDioxide + Fire. Fire + Flour → Fire + Smoke (dust explosion).

**Acid / base / salts**
- Acid + Stone / Wood / Plant / Metal / Sand / Limestone / Paper / Cloth / Meat / Bread / CopperOxide → Smoke (+ Water/CO2 where noted) and consumes acid.
- Acid + Water → Water (neutralised). Acid + Lye / Ammonia / BakingSoda / Quicklime / SlakedLime → Water + Salt/Smoke (neutralised).
- Acid + Bleach → Chlorine + Water. Acid + Milk → Cheese + Water. Acid + Vinegar/LemonJuice → no reaction (both acids).
- Vinegar / LemonJuice + BakingSoda → CO2 + Water. Vinegar + Milk → Cheese + Water.
- Bleach + Ammonia → toxic Smoke + Water. Bleach + HydrogenPeroxide → Oxygen + Water.
- Lye + Oil → Soap. Lye + Water → SoapyWater. Soap + Water → SoapyWater. SoapyWater + Oil → Water + SoapyWater (cleans).
- Salt + Water → Brine. Brine + Lava/Fire → Salt + Steam. Brine + Heat → Salt + Steam.
- Sugar + Water → Syrup. Honey + Water → Syrup. Syrup + Heat/Fire → Caramel + Smoke. Caramel + Fire → Ash.
- Milk + Acid/Vinegar/LemonJuice → Cheese + Water.
- HydrogenPeroxide + Heat/Fire/Lava → Water + Oxygen.

**Metals / minerals**
- Iron + Water + Oxygen (both adjacent) → Rust. Iron + Acid → Hydrogen + Rust. Iron + Sulfur → Slag (iron sulfide).
- Copper + Oxygen + Water → CopperOxide. Copper + Acid → Hydrogen + Smoke. CopperOxide + Acid → Water + Smoke.
- Lead + Lava → Lava (melts). Lead + Acid → Hydrogen + Smoke.
- Sodium / Potassium + Water → Lye + Hydrogen + Fire (violent, small explosion). Calcium + Water → SlakedLime + Hydrogen.
- Quicklime + Water → SlakedLime + Fire. SlakedLime + CO2 → Limestone. Limestone + Acid → CO2 + Water.
- Uranium + Water → Steam + Fire (slow). Uranium + Lava → Lead (slow decay).
- Lava + Sand → Glass. Lava + Metal/Lead → Lava (melts). Lava + Ice/Snow → Water + Stone. Lava + Water → Stone + Steam.
- Clay + Water → Mud. Mud + Heat/Fire/Lava → Clay. Clay + Fire/Lava → Brick. Cement + Water → Concrete.
- Snow + Heat/Fire/Lava → Water. Snow + Water → Ice (slow). Ice + Heat/Fire/Lava → Water. Ice + Water → Ice (slow freeze).
- Dirt + Seeds + Water → Plant (slow). Plant + Water → Plant (growth). Crystal + Water → Crystal (slow growth).
- Sponge + Water → WetSponge. WetSponge + Heat/Fire/Lava → Sponge + Steam.
- Wax + Heat/Fire/Lava → LiquidWax. LiquidWax + cold (Ice/Snow/Water) → Wax. LiquidWax + Fire → Fire.
- Egg + Heat/Fire/Lava → CookedEgg. Cheese/Chocolate/Butter + Heat → same material with a short "melt" chance? (optional; at minimum they burn).

**Gases**
- Steam rises, condenses to Water when life expires or near Ice/Glass/Snow. Smoke rises and fades. CO2 is heavier and sinks slowly, extinguishes fire. Hydrogen/Methane/Oxygen/Nitrogen/Chlorine/Ammonia/SulfurDioxide rise. Chlorine + Hydrogen → Acid. Chlorine + Sodium → Salt. Chlorine + Ammonia → Smoke. Ammonia + Acid → Water + Smoke. SulfurDioxide + Water → Acid.
- Fire + Water → Steam (fire dies). Fire + Ice/Snow → Water. Fire + Steam → Steam.

## Implementation notes
- Use a helper `react(mut w, x, y, z, i, m)` that checks the 6-neighbourhood (and a few diagonal pairs where needed) and returns true if the cell was consumed/transformed.
- Keep the 6-neighbour scan cheap: only run reaction checks for reactive materials; inert materials (Air, Wall, Gold, Glass, Obsidian, Basalt, Pumice, Concrete, Brick, Slag, Ash, Rust, Nitrogen, Mercury) skip it.
- Deterministic RNG only. No host imports. All new IDs must be accepted by `sim_place`, `sim_place_box`, `sim_set_cell` (0..95).
- Add Blood tests for at least 30 representative reactions across every family, plus a test that every ID 0..95 can be placed and read back.
