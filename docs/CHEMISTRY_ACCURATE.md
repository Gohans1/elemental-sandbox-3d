# Elemental Sandbox 3D — Accurate Chemistry Specification

This supersedes the reaction list in `docs/CHEMISTRY.md` wherever they differ. The user requires reactions that are **real, balanced, and not invented**: no fake products, no missing products, no "acid turns sand into smoke" style rules.

## Model and honest simplifications

- The grid is a cellular automaton, not a molecular simulator. Each cell is a **packet** of a substance; one reaction event converts a small packet of reactants into a small packet of products.
- **Air is treated as an oxygen-containing atmosphere (about 21% O2).** Combustion therefore uses atmospheric oxygen. Pure `Oxygen` is an accelerant: it makes fire live longer and makes hydrogen/oxygen mixtures explode.
- **Water is liquid water.** `Steam` is H2O(g). `Ice` and `Snow` are solid H2O.
- **Acid** is aqueous hydrochloric acid, HCl(aq). `HydrogenChloride` (HCl gas) is the dry gas; it dissolves in water to give `Acid`.
- **Lye** is sodium hydroxide, NaOH. `PotassiumHydroxide` is KOH.
- **Brine** is aqueous NaCl. `Salt` is solid NaCl.
- **Vinegar** is aqueous acetic acid, CH3COOH. `LemonJuice` is aqueous citric acid, H3C6H5O7. `BakingSoda` is NaHCO3.
- **Bleach** is aqueous sodium hypochlorite, NaOCl. `HydrogenPeroxide` is H2O2(aq).
- **Milk + acid → Cheese + Water** represents casein curdling; whey is mostly water and is represented as Water. This is real food chemistry, not a made-up equation.
- **Lye + Oil → Soap + Water** represents saponification of a triglyceride; glycerol is represented as Water. Real.
- **Caramelisation** (Sugar/Honey/Syrup + heat → Caramel + Steam) is a real complex browning reaction; the exact caramel composition is a mixture, represented by Caramel.
- **Polymer/organic combustion** (Wood, Paper, Cloth, Plastic, Rubber, food, etc.) is represented by the real complete-combustion products CO2 + H2O, plus Ash where the material contains mineral residue. It is not a single balanced molecular equation because these materials are mixtures/polymers.
- **TNT detonation** uses the balanced simplified equation `2 C7H5N3O6 → 3 N2 + 5 H2O + 7 CO + 7 C`.
- **Gunpowder** uses the classic balanced ideal equation `2 KNO3 + S + 3 C → K2S + N2 + 3 CO2`.
- **Thermite** uses `2 Al + Fe2O3 → 2 Fe + Al2O3`; `MoltenIron` is Fe(l), `Slag` is Al2O3.
- **Uranium is inert** in this game. Radioactive decay is nuclear, not chemical, and its half-life is billions of years; no fake "uranium + water → fire" rule.
- Materials not listed in a reaction below are **inert** or only undergo the physical changes listed (melting, freezing, dissolving, drying, absorption). They do not react just to make the game busier.

## New product materials (IDs 96–107)

| id | key | name | class | formula / meaning |
|---:|---|---|---|---|
| 96 | carbon_monoxide | Carbon Monoxide | gas | CO, toxic, flammable |
| 97 | potassium_sulfide | Potassium Sulfide | solid | K2S, gunpowder residue |
| 98 | magnesium_oxide | Magnesium Oxide | solid | MgO, white ash from Mg combustion |
| 99 | sodium_acetate | Sodium Acetate | solid | CH3COONa |
| 100 | calcium_chloride | Calcium Chloride | solid | CaCl2 |
| 101 | iron_chloride | Iron(II) Chloride | solid | FeCl2 |
| 102 | molten_iron | Molten Iron | liquid | Fe(l), hot, glows |
| 103 | potassium_hydroxide | Potassium Hydroxide | solid | KOH |
| 104 | chloramine | Chloramine | gas | NH2Cl, toxic |
| 105 | ammonium_chloride | Ammonium Chloride | solid | NH4Cl, white smoke |
| 106 | hydrogen_chloride | Hydrogen Chloride | gas | HCl(g), acidic gas |
| 107 | sodium_citrate | Sodium Citrate | solid | Na3C6H5O7 |

Total materials: **108** (IDs 0–107). IDs 0–95 keep their existing meanings from `docs/CHEMISTRY.md`.

## Accurate reactions (implement these; remove the stylised ones)

### A. Combustion and explosions (air O2 implicit; pure O2 accelerates)

| # | Reactants (adjacent, with Fire/heat) | Products | Equation / basis |
|---:|---|---|---|
| A1 | Hydrogen + Fire | Steam | 2 H2 + O2 → 2 H2O |
| A2 | Hydrogen + Oxygen + Fire | Steam (explosion) | 2 H2 + O2 → 2 H2O |
| A3 | Methane + Fire | Carbon Dioxide + Steam | CH4 + 2 O2 → CO2 + 2 H2O |
| A4 | Carbon Monoxide + Fire | Carbon Dioxide | 2 CO + O2 → 2 CO2 |
| A5 | Alcohol + Fire | Carbon Dioxide + Steam | C2H5OH + 3 O2 → 2 CO2 + 3 H2O |
| A6 | Gasoline + Fire | Carbon Dioxide + Steam | C8H18 + 12.5 O2 → 8 CO2 + 9 H2O (octane model) |
| A7 | Oil + Fire | Carbon Dioxide + Steam | generic hydrocarbon combustion |
| A8 | Wax or Liquid Wax + Fire | Carbon Dioxide + Steam | C25H52 + 38 O2 → 25 CO2 + 26 H2O |
| A9 | Coal + Fire | Carbon Dioxide + Ash | C + O2 → CO2; ash is mineral residue |
| A10 | Charcoal + Fire | Carbon Dioxide + Ash | C + O2 → CO2; small ash residue |
| A11 | Sulfur + Fire | Sulfur Dioxide | S + O2 → SO2 |
| A12 | Magnesium + Fire | Magnesium Oxide + Fire | 2 Mg + O2 → 2 MgO (bright white flame) |
| A13 | Gunpowder + Fire | Nitrogen + Carbon Dioxide + Potassium Sulfide (explosion) | 2 KNO3 + S + 3 C → K2S + N2 + 3 CO2 |
| A14 | TNT + Fire | Nitrogen + Steam + Carbon Monoxide + Ash (large explosion) | 2 C7H5N3O6 → 3 N2 + 5 H2O + 7 CO + 7 C |
| A15 | Thermite + Fire | Molten Iron + Slag | 2 Al + Fe2O3 → 2 Fe + Al2O3 |
| A16 | Wood, Paper, Cloth, Leaves, Plant, Flour, Meat, Bread, Cheese, Chocolate, Butter, Cooked Egg, Caramel, Plastic, Rubber + Fire | Carbon Dioxide + Steam + Ash | complete combustion of organic/polymer material; Flour is a fast dust explosion |
| A17 | Sugar + Fire | Carbon Dioxide + Steam | C12H22O11 + 12 O2 → 12 CO2 + 11 H2O |
| A18 | Honey or Syrup + Fire | Carbon Dioxide + Steam + Ash | sugar solution combustion; ash from impurities |
| A19 | Oxygen + Fire | Fire (longer life) | O2 supports combustion; no new product |
| A20 | Carbon Dioxide + Fire | Carbon Dioxide + Air | CO2 smothers fire by displacing air (physical) |
| A21 | Water + Fire | Steam | H2O(l) → H2O(g) (physical quenching) |
| A22 | Ice or Snow + Fire | Water | H2O(s) → H2O(l) (physical) |

### B. Acid, base, salts and gases

| # | Reactants | Products | Equation / basis |
|---:|---|---|---|
| B1 | Acid + Lye | Salt + Water | HCl + NaOH → NaCl + H2O |
| B2 | Acid + Potassium Hydroxide | Salt + Water | HCl + KOH → KCl + H2O (KCl is represented by Salt; see note) |
| B3 | Acid + Limestone | Calcium Chloride + Carbon Dioxide + Water | 2 HCl + CaCO3 → CaCl2 + CO2 + H2O |
| B4 | Acid + Quicklime | Calcium Chloride + Water | 2 HCl + CaO → CaCl2 + H2O |
| B5 | Acid + Slaked Lime | Calcium Chloride + Water | 2 HCl + Ca(OH)2 → CaCl2 + 2 H2O |
| B6 | Acid + Bleach | Chlorine + Water + Salt | 2 HCl + NaOCl → Cl2 + NaCl + H2O |
| B7 | Acid + Ammonia | Ammonium Chloride | HCl + NH3 → NH4Cl |
| B8 | Acid + Iron | Iron(II) Chloride + Hydrogen | Fe + 2 HCl → FeCl2 + H2 |
| B9 | Acid + Baking Soda | Salt + Carbon Dioxide + Water | HCl + NaHCO3 → NaCl + CO2 + H2O |
| B10 | Acid + Milk | Cheese + Water | casein curdling (real; whey ≈ Water) |
| B11 | Vinegar + Baking Soda | Sodium Acetate + Carbon Dioxide + Water | CH3COOH + NaHCO3 → CH3COONa + CO2 + H2O |
| B12 | Lemon Juice + 3 Baking Soda | Sodium Citrate + 3 Carbon Dioxide + 3 Water | H3C6H5O7 + 3 NaHCO3 → Na3C6H5O7 + 3 CO2 + 3 H2O |
| B13 | Bleach + Ammonia | Chloramine + Lye | NaOCl + NH3 → NH2Cl + NaOH |
| B14 | Bleach + Hydrogen Peroxide | Salt + Water + Oxygen | NaOCl + H2O2 → NaCl + H2O + O2 |
| B15 | Hydrogen Peroxide + heat/Fire/Lava | Water + Oxygen | 2 H2O2 → 2 H2O + O2 |
| B16 | Hydrogen Chloride + Water | Acid | HCl(g) → HCl(aq) |
| B17 | Hydrogen Chloride + Ammonia | Ammonium Chloride | HCl + NH3 → NH4Cl |
| B18 | Hydrogen Chloride + Lye | Salt + Water | HCl + NaOH → NaCl + H2O |
| B19 | Hydrogen Chloride + Limestone | Calcium Chloride + Carbon Dioxide + Water | 2 HCl + CaCO3 → CaCl2 + CO2 + H2O |
| B20 | Hydrogen Chloride + Bleach | Chlorine + Water + Salt | 2 HCl + NaOCl → Cl2 + NaCl + H2O |
| B21 | Hydrogen Chloride + Iron | Iron(II) Chloride + Hydrogen | Fe + 2 HCl → FeCl2 + H2 |
| B22 | Hydrogen Chloride + Baking Soda | Salt + Carbon Dioxide + Water | HCl + NaHCO3 → NaCl + CO2 + H2O |
| B23 | Hydrogen Chloride + Quicklime | Calcium Chloride + Water | 2 HCl + CaO → CaCl2 + H2O |
| B24 | Hydrogen Chloride + Slaked Lime | Calcium Chloride + Water | 2 HCl + Ca(OH)2 → CaCl2 + 2 H2O |
| B25 | Ammonium Chloride + heat/Fire/Lava | Ammonia + Hydrogen Chloride | NH4Cl → NH3 + HCl (thermal decomposition) |
| B26 | Sodium Acetate + Acid | Vinegar + Salt | CH3COONa + HCl → CH3COOH + NaCl |
| B27 | Chlorine + Hydrogen + Fire/light | Hydrogen Chloride | H2 + Cl2 → 2 HCl |
| B28 | Chlorine + Sodium | Salt | 2 Na + Cl2 → 2 NaCl |
| B29 | Sulfur Dioxide + Water | Sulfurous Acid | SO2 + H2O → H2SO3 (add material 108 if implemented; otherwise leave SO2 inert) |
| B30 | Carbon Dioxide + Slaked Lime | Limestone + Water | Ca(OH)2 + CO2 → CaCO3 + H2O |

Note on B2: KCl and NaCl are both alkali chlorides; the game has one `Salt` material. This is a deliberate simplification of the spectator ion, not an invented product. If strict formula identity is required, add KCl as a separate material; otherwise document `Salt` as "alkali chloride (NaCl/KCl)".

### C. Metals, minerals, water and phase changes

| # | Reactants | Products | Equation / basis |
|---:|---|---|---|
| C1 | Iron + Water (+ air O2) | Rust | 4 Fe + 3 O2 + 6 H2O → 4 Fe(OH)3 → 2 Fe2O3·3H2O |
| C2 | Copper + Oxygen + heat/Fire/Lava | Copper Oxide | 2 Cu + O2 → 2 CuO |
| C3 | Sodium + Water | Lye + Hydrogen + Fire (violent) | 2 Na + 2 H2O → 2 NaOH + H2 + heat |
| C4 | Potassium + Water | Potassium Hydroxide + Hydrogen + Fire (violent) | 2 K + 2 H2O → 2 KOH + H2 + heat |
| C5 | Calcium + Water | Slaked Lime + Hydrogen | Ca + 2 H2O → Ca(OH)2 + H2 |
| C6 | Quicklime + Water | Slaked Lime + Fire | CaO + H2O → Ca(OH)2 + heat |
| C7 | Slaked Lime + Carbon Dioxide | Limestone + Water | Ca(OH)2 + CO2 → CaCO3 + H2O |
| C8 | Lye + Oil | Soap + Water | saponification; glycerol ≈ Water |
| C9 | Potassium Hydroxide + Oil | Soap + Water | saponification; glycerol ≈ Water |
| C10 | Lava + Sand | Glass | molten SiO2-rich sand fuses to glass (physical/chemical, real) |
| C11 | Lava + Water | Stone + Steam | lava quenches to rock; water boils (physical) |
| C12 | Lava + Ice or Snow | Stone + Water | heat transfer; lava solidifies, ice melts (physical) |
| C13 | Lava + Metal | Lava | metal melts into the lava (physical; no new chemical product) — optional, or make Metal inert to lava |
| C14 | Molten Iron + Water/Ice/Snow | Iron + Steam | Fe(l) cools to Fe(s); water boils (physical) |
| C15 | Clay + Fire/Lava | Brick | ceramic firing (real) |
| C16 | Clay + Water | Mud | physical |
| C17 | Mud + heat/Fire/Lava | Clay + Steam | drying (physical) |
| C18 | Cement + Water | Concrete | hydration/setting (real) |
| C19 | Snow + heat/Fire/Lava | Water | melting (physical) |
| C20 | Ice + heat/Fire/Lava | Water | melting (physical) |
| C21 | Water + Ice or Snow | Ice (slow) | freezing (physical) |
| C22 | Wax + heat/Fire/Lava | Liquid Wax | melting (physical) |
| C23 | Liquid Wax + Ice/Snow/Water | Wax | solidification (physical) |
| C24 | Sponge + Water | Wet Sponge | absorption (physical) |
| C25 | Wet Sponge + heat/Fire/Lava | Sponge + Steam | drying (physical) |
| C26 | Soap + Water | Soapy Water | dissolution (physical) |
| C27 | Salt + Water | Brine | dissolution (physical) |
| C28 | Brine + heat/Fire/Lava | Salt + Steam | evaporation (physical) |
| C29 | Sugar + Water | Syrup | dissolution (physical) |
| C30 | Honey + Water | Syrup | dilution (physical) |
| C31 | Sugar/Honey/Syrup + heat/Fire/Lava | Caramel + Steam | caramelisation (real complex browning) |
| C32 | Egg + heat/Fire/Lava | Cooked Egg | protein denaturation (real) |
| C33 | Seeds + Dirt + Water | Plant | germination/growth (real biological) |
| C34 | Plant + Water | Plant | growth (real biological) |
| C35 | Crystal + Water | Crystal | crystallisation/growth (physical) |
| C36 | Milk + Acid/Vinegar/Lemon Juice | Cheese + Water | curdling (real; whey ≈ Water) |

### D. Explicitly removed (do NOT implement)

These were in the earlier stylised catalogue and are not real as written:
- Acid + Sand/Stone/Wood/Plant/Metal/Paper/Cloth/Meat/Bread → Smoke. (Acid does not turn sand into smoke; generic Metal is not a specific element; organic "dissolving" is not a clean reaction.)
- Acid + Water → Water. (Dilution is not a reaction that destroys acid; leave Acid unchanged or implement dilution separately.)
- Lava + Metal → Lava as a chemical reaction. (It is only physical melting; either make Metal inert to lava or implement a molten-metal phase.)
- Uranium + Water → Steam + Fire. (Radioactive decay is nuclear and not observable on game timescales; Uranium is inert.)
- Lead + Lava → Lava. (Physical melting only; Lead is inert unless a Molten Lead phase is added.)
- Milk + Acid → Cheese + Water as a pure chemical equation is replaced by the curdling note in C36.
- "Saltpeter + Sugar + Fire → smoke" without balanced products. (Omit unless Potassium Carbonate and exact stoichiometry are added.)
- "Chlorine + Ammonia → toxic smoke" without products. (Use Bleach + Ammonia → Chloramine + Lye; or add the balanced NH4Cl/N2 reaction if implemented.)
- "Soapy Water + Oil → Water + Soapy Water" as destruction of oil. (Emulsification is physical; leave Oil unchanged or model droplets, not destruction.)
- "Lye + Water → Soapy Water". (NaOH solution is not soap; Soapy Water requires Soap.)
- "Uranium + Lava → Lead". (Nuclear transmutation is not chemical and is not observable here.)

## Implementation priority

If time is tight, implement in this order: A1–A22, B1–B27, C1–C36. Every implemented rule must match a row above. If a rule cannot be implemented accurately, leave the material inert rather than inventing a reaction. Add Blood tests for every implemented reaction family and a test that removed fake rules do not occur (e.g. Acid + Sand leaves Sand; Uranium + Water leaves Uranium and Water; Acid + Water leaves Acid).
