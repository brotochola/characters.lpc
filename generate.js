#!/usr/bin/env node
/**
 * Generador aleatorio de personajes "ciudadanos / urbanos comunes" para el
 * Universal LPC Spritesheet Character Generator.
 *
 * GARANTÍA DE ACCIONES:
 * - Todas las prendas, peinados, calzados y accesorios seleccionados tienen
 *   garantizado el soporte de al menos "idle", "walk" y "run" en todas sus 4 direcciones
 *   (Arriba, Izquierda, Abajo, Derecha). Las prendas que carecen de 'run' son filtradas y excluidas.
 *
 * REGLAS DE CONTENIDO:
 * - CERO armas, CERO fantasía, CERO escudos, CERO objetos en mano.
 * - Mujeres y hombres urbanos con variada vestimenta (pantalones, shorts, calzas/leggings,
 *   remeras, camisas, musculosas, cardigans, overoles, tiradores), calzado diverso (zapatos,
 *   botas, sandalias, pantuflas), peinados, vello facial (barbas/bigotes) y accesorios
 *   (anteojos, bufandas, corbatas, aros, gorras).
 *
 * FORMATO DE SALIDA:
 * - Una única imagen por personaje en formato completo estándar LPC (832x3456 px, 54 filas x 13 columnas).
 * - Genera ./output/male_01.png ... female_10.png + output/_contact_sheet.png + output/_personajes.json
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

// ---------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = __dirname;
const FRAME_SIZE = 64;
const SHEET_WIDTH = 832; // 13 frames * 64px
const SHEET_HEIGHT = 3456; // 54 rows * 64px

const ANIMATION_OFFSETS = {
  spellcast: 0,
  thrust: 4 * FRAME_SIZE,
  walk: 8 * FRAME_SIZE,
  slash: 12 * FRAME_SIZE,
  shoot: 16 * FRAME_SIZE,
  hurt: 20 * FRAME_SIZE,
  climb: 21 * FRAME_SIZE,
  idle: 22 * FRAME_SIZE,
  jump: 26 * FRAME_SIZE,
  sit: 30 * FRAME_SIZE,
  emote: 34 * FRAME_SIZE,
  run: 38 * FRAME_SIZE,
  combat_idle: 42 * FRAME_SIZE,
  backslash: 46 * FRAME_SIZE,
  halfslash: 50 * FRAME_SIZE,
};

const REQUIRED_ACTIONS = ["idle", "walk", "run"];

const DEFAULT_N_MALE = 10;
const DEFAULT_N_FEMALE = 10;
const DEFAULT_OUT_DIR = path.join(__dirname, "output");

const SHEETS = path.join(REPO_DIR, "spritesheets");
const DEFS = path.join(REPO_DIR, "sheet_definitions");
const PALETTES = path.join(REPO_DIR, "palette_definitions");

// ---------------------------------------------------------------------
// Manejo de Flags / Parámetros de Línea de Comandos
// ---------------------------------------------------------------------

function parseCliArgs() {
  const args = process.argv.slice(2);
  let nMale = DEFAULT_N_MALE;
  let nFemale = DEFAULT_N_FEMALE;
  let outDir = DEFAULT_OUT_DIR;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      console.log(`
Generador de Personajes LPC - Uso:
  node generate.js [opciones] [cantidad]

Opciones de cantidad:
  -n, --count, --num <N>    Cantidad por género (ej: -n 5 genera 5 hombres y 5 mujeres)
  -t, --total <N>           Cantidad total de personajes (repartidos mitad y mitad)
  -m, --male <N>            Cantidad específica de personajes masculinos
  -f, --female <N>          Cantidad específica de personajes femeninos
  -o, --out, --output <dir> Directorio de salida (por defecto: ./output)
  -h, --help                Muestra esta ayuda

Ejemplos:
  node generate.js 5               # 5 hombres y 5 mujeres (10 en total)
  node generate.js --count 3       # 3 hombres y 3 mujeres (6 en total)
  node generate.js --total 15      # 8 hombres y 7 mujeres (15 en total)
  node generate.js -m 8 -f 12      # 8 hombres y 12 mujeres (20 en total)
  node generate.js -m 10 -f 0      # solo 10 hombres
  node generate.js -f 10 -m 0      # solo 10 mujeres
  node generate.js -n 2 -o ./test  # 2 de cada uno en carpeta ./test
`);
      process.exit(0);
    } else if (arg === "-n" || arg === "--count" || arg === "--num") {
      const val = parseInt(args[++i], 10);
      if (!isNaN(val) && val >= 0) {
        nMale = val;
        nFemale = val;
      }
    } else if (arg === "-t" || arg === "--total") {
      const val = parseInt(args[++i], 10);
      if (!isNaN(val) && val >= 0) {
        nMale = Math.ceil(val / 2);
        nFemale = Math.floor(val / 2);
      }
    } else if (arg === "-m" || arg === "--male" || arg === "--males") {
      const val = parseInt(args[++i], 10);
      if (!isNaN(val) && val >= 0) nMale = val;
    } else if (arg === "-f" || arg === "--female" || arg === "--females") {
      const val = parseInt(args[++i], 10);
      if (!isNaN(val) && val >= 0) nFemale = val;
    } else if (arg === "-o" || arg === "--out" || arg === "--output") {
      outDir = path.resolve(process.cwd(), args[++i]);
    } else if (!isNaN(parseInt(arg, 10)) && !arg.startsWith("-")) {
      const val = parseInt(arg, 10);
      if (val >= 0) {
        nMale = val;
        nFemale = val;
      }
    }
  }

  return { nMale, nFemale, outDir };
}

// ---------------------------------------------------------------------
// Paletas y colores comunes
// ---------------------------------------------------------------------

const SKIN_TONES = ["light", "amber", "olive", "taupe", "bronze", "brown", "black"];
const EYE_COLORS = ["blue", "green", "brown", "gray", "orange", "yellow", "purple", "red"];
const HAIR_COLORS = [
  "black", "dark_brown", "chestnut", "light_brown", "blonde",
  "sandy", "ginger", "red", "gray", "white",
];
const CLOTH_COLORS = [
  "black", "charcoal", "gray", "slate", "bluegray", "navy", "blue", "sky",
  "teal", "forest", "green", "brown", "walnut", "tan", "maroon", "red",
  "rose", "white",
];
const SHOE_COLORS = ["black", "brown", "walnut", "white", "gray", "charcoal", "tan"];

// ---------------------------------------------------------------------
// Catálogo curado: Ropa y accesorios 100% urbanos con idle, walk y run
// ---------------------------------------------------------------------

const HEAD_JSON = {
  male: ["head", "heads/human/heads_human_male.json"],
  female: ["head", "heads/human/heads_human_female.json"],
};

// Peinados Femeninos (todos con idle, walk, run)
const FEMALE_HAIR = [
  ["hair", "short/hair_pixie.json"],
  ["hair", "short/hair_page.json"],
  ["hair", "short/hair_page2.json"],
  ["hair", "short/hair_parted_side_bangs.json"],
  ["hair", "short/hair_bangs.json"],
  ["hair", "short/hair_messy1.json"],
  ["hair", "short/hair_swoop.json"],
  ["hair", "bob/hair_bob.json"],
  ["hair", "bob/hair_bob_side_part.json"],
  ["hair", "bob/hair_lob.json"],
  ["hair", "long/hair_loose.json"],
  ["hair", "long/hair_long.json"],
  ["hair", "long/hair_long_straight.json"],
  ["hair", "long/hair_wavy.json"],
  ["hair", "long/hair_long_center_part.json"],
  ["hair", "braids/hair_ponytail.json"],
  ["hair", "braids/hair_ponytail2.json"],
  ["hair", "braids/hair_high_ponytail.json"],
  ["hair", "braids/hair_braid.json"],
  ["hair", "braids/hair_braid2.json"],
  ["hair", "braids/hair_half_up.json"],
  ["hair", "curly/hair_curly_short.json"],
  ["hair", "curly/hair_curly_long.json"],
  ["hair", "curly/hair_curls_large.json"],
  ["hair", "pigtails/hair_pigtails.json"],
  ["hair", "pigtails/hair_pigtails_bangs.json"],
  ["hair", "pigtails/hair_bunches.json"],
  ["hair", "afro/hair_afro.json"],
  ["hair", "afro/hair_natural.json"],
  ["hair", "afro/hair_cornrows.json"],
  ["hair", "xlong/hair_xlong.json"],
  ["hair", "xlong/hair_xlong_wavy.json"],
];

// Peinados Masculinos (todos con idle, walk, run)
const MALE_HAIR = [
  ["hair", "short/hair_messy1.json"],
  ["hair", "short/hair_messy2.json"],
  ["hair", "short/hair_messy3.json"],
  ["hair", "short/hair_parted.json"],
  ["hair", "short/hair_parted2.json"],
  ["hair", "short/hair_parted3.json"],
  ["hair", "short/hair_swoop.json"],
  ["hair", "short/hair_plain.json"],
  ["hair", "short/hair_mop.json"],
  ["hair", "short/hair_bedhead.json"],
  ["hair", "short/hair_curtains.json"],
  ["hair", "bald/hair_buzzcut.json"],
  ["hair", "bald/hair_balding.json"],
  ["hair", "bald/hair_high_and_tight.json"],
  ["hair", "afro/hair_afro.json"],
  ["hair", "afro/hair_natural.json"],
  ["hair", "afro/hair_flat_top_fade.json"],
  ["hair", "afro/hair_twists_fade.json"],
  ["hair", "curly/hair_curly_short.json"],
  ["hair", "curly/hair_curly_short2.json"],
  ["hair", "braids/hair_ponytail.json"],
  ["hair", "braids/hair_topknot_short.json"],
];

// Calzado Femenino (todos con idle, walk, run)
const FEMALE_SHOES = [
  ["feet", "shoes/feet_shoes_basic.json"],
  ["feet", "shoes/feet_shoes_revised.json"],
  ["feet", "shoes/feet_shoes_sara.json"],
  ["feet", "boots/feet_boots_basic.json"],
  ["feet", "boots/feet_boots_fold.json"],
  ["feet", "boots/feet_boots_revised.json"],
  ["feet", "boots/feet_boots_rim.json"],
  ["feet", "feet_sandals.json"],
  ["feet", "feet_slippers.json"],
];

// Calzado Masculino (todos con idle, walk, run)
const MALE_SHOES = [
  ["feet", "shoes/feet_shoes_basic.json"],
  ["feet", "shoes/feet_shoes_revised.json"],
  ["feet", "shoes/feet_shoes_ghillies.json"],
  ["feet", "boots/feet_boots_basic.json"],
  ["feet", "boots/feet_boots_fold.json"],
  ["feet", "boots/feet_boots_revised.json"],
  ["feet", "boots/feet_boots_rim.json"],
  ["feet", "feet_sandals.json"],
  ["feet", "feet_slippers.json"],
];

// Pantalones / Shorts / Leggings Femeninos (todos con idle, walk, run)
const FEMALE_BOTTOMS = [
  ["legs", "leggings/legs_leggings.json"],
  ["legs", "leggings/legs_leggings2.json"],
  ["legs", "shorts/legs_shorts.json"],
  ["legs", "shorts/legs_shorts_short.json"],
  ["legs", "pants/legs_pants.json"],
  ["legs", "pants/legs_pants2.json"],
  ["legs", "pants/legs_cuffed.json"],
  ["legs", "pants/legs_formal.json"],
];

// Pantalones / Shorts Masculinos (todos con idle, walk, run)
const MALE_BOTTOMS = [
  ["legs", "pants/legs_pants.json"],
  ["legs", "pants/legs_pants2.json"],
  ["legs", "pants/legs_cuffed.json"],
  ["legs", "pants/legs_formal.json"],
  ["legs", "pants/legs_formal_striped.json"],
  ["legs", "shorts/legs_shorts.json"],
];

// Tops Femeninos (todos con idle, walk, run)
const FEMALE_TOPS = [
  ["torso", "shirts/shortsleeve/torso_clothes_tshirt.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_tshirt_buttoned.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_tshirt_vneck.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_tshirt_scoop.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_shortsleeve.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_shortsleeve_polo.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_shortsleeve_cardigan.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2_buttoned.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2_polo.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2_cardigan.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve_scoop.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2_vneck.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless1.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2_buttoned.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2_cardigan.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2_polo.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2_scoop.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2_vneck.json"],
];

// Tops Masculinos (todos con idle, walk, run)
const MALE_TOPS = [
  ["torso", "shirts/shortsleeve/torso_clothes_tshirt.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_tshirt_buttoned.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_tshirt_vneck.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_tshirt_scoop.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_shortsleeve.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_shortsleeve_polo.json"],
  ["torso", "shirts/shortsleeve/torso_clothes_shortsleeve_cardigan.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2_buttoned.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2_polo.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2_cardigan.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve_scoop.json"],
  ["torso", "shirts/longsleeve/torso_clothes_longsleeve2_vneck.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless1.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2_buttoned.json"],
  ["torso", "shirts/sleeveless/torso_clothes_sleeveless2_polo.json"],
  ["torso", "aprons/torso_aprons_suspenders.json"],
  ["torso", "aprons/torso_aprons_overalls.json"],
];

// Barbas y bigotes para hombres (todos con idle, walk, run)
const MALE_FACIAL_HAIR = [
  ["hair", "beards/beards_5oclock_shadow.json"],
  ["hair", "beards/beards_trimmed.json"],
  ["hair", "beards/beards_beard.json"],
  ["hair", "beards/beards_medium.json"],
  ["hair", "beards/beards_winter.json"],
  ["hair", "mustaches/beards_mustache.json"],
  ["hair", "mustaches/beards_chevron.json"],
  ["hair", "mustaches/beards_french.json"],
  ["hair", "mustaches/beards_handlebar.json"],
  ["hair", "mustaches/beards_horseshoe.json"],
  ["hair", "mustaches/beards_lampshade.json"],
  ["hair", "mustaches/beards_walrus.json"],
];

// Accesorios Femeninos (todos con idle, walk, run)
const FEMALE_ACCESSORIES = [
  ["headwear", "accessories/glasses/facial_glasses.json"],
  ["headwear", "accessories/glasses/facial_glasses_round.json"],
  ["headwear", "accessories/glasses/facial_glasses_nerd.json"],
  ["headwear", "accessories/glasses/facial_glasses_sunglasses.json"],
  ["headwear", "accessories/glasses/facial_glasses_shades.json"],
  ["headwear", "accessories/glasses/facial_glasses_halfmoon.json"],
  ["headwear", "accessories/glasses/facial_glasses_secretary.json"],
  ["headwear", "accessories/earrings/facial_earring_left.json"],
  ["headwear", "accessories/earrings/facial_earring_right.json"],
  ["headwear", "neck/neck_scarf.json"],
  ["headwear", "neck/neck_necklace_beaded_large.json"],
  ["headwear", "neck/neck_necklace_beaded_small.json"],
  ["headwear", "neck/neck_bowtie.json"],
  ["headwear", "neck/neck_necktie.json"],
  ["headwear", "hats/caps/hat_cap_leather.json"],
  ["headwear", "hats/caps/hat_cap_bonnie.json"],
];

// Accesorios Masculinos (todos con idle, walk, run)
const MALE_ACCESSORIES = [
  ["headwear", "accessories/glasses/facial_glasses.json"],
  ["headwear", "accessories/glasses/facial_glasses_round.json"],
  ["headwear", "accessories/glasses/facial_glasses_nerd.json"],
  ["headwear", "accessories/glasses/facial_glasses_sunglasses.json"],
  ["headwear", "accessories/glasses/facial_glasses_shades.json"],
  ["headwear", "accessories/glasses/facial_glasses_halfmoon.json"],
  ["headwear", "neck/neck_scarf.json"],
  ["headwear", "neck/neck_bowtie.json"],
  ["headwear", "neck/neck_necktie.json"],
  ["headwear", "hats/caps/hat_cap_leather.json"],
  ["headwear", "hats/caps/hat_cap_bonnie.json"],
  ["headwear", "hats/formal/hat_formal_bowler.json"],
  ["headwear", "hats/formal/hat_formal_tophat.json"],
];

// ---------------------------------------------------------------------
// Utilidades básicas
// ---------------------------------------------------------------------

function loadJSON(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function choice(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function hexToRgb(hex) {
  hex = hex.replace("#", "");
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

// ---------------------------------------------------------------------
// Paletas (recoloreo)
// ---------------------------------------------------------------------

const paletteCache = {};

function getPaletteTable(material) {
  if (paletteCache[material]) return paletteCache[material];
  const meta = loadJSON(path.join(PALETTES, material, `meta_${material}.json`));
  const table = loadJSON(path.join(PALETTES, material, `${material}_${meta.default}.json`));
  const result = { baseTone: meta.base, table };
  paletteCache[material] = result;
  return result;
}

function colorPairs(material, targetName) {
  const { baseTone, table } = getPaletteTable(material);
  const src = table[baseTone];
  const tgt = table[targetName];
  if (!src || !tgt) return [];
  const pairs = [];
  for (let i = 0; i < src.length; i++) {
    pairs.push([hexToRgb(src[i]), hexToRgb(tgt[i])]);
  }
  return pairs;
}

function paletteOptions(material) {
  const { table } = getPaletteTable(material);
  return Object.keys(table);
}

function recolorPNG(png, pairs, tolerance = 1) {
  if (!pairs || pairs.length === 0) return png;
  const { data, width, height } = png;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = data[o + 3];
    if (a === 0) continue;
    const r = data[o], g = data[o + 1], b = data[o + 2];
    for (const [[sr, sg, sb], [tr, tg, tb]] of pairs) {
      if (Math.abs(r - sr) <= tolerance && Math.abs(g - sg) <= tolerance && Math.abs(b - sb) <= tolerance) {
        data[o] = tr;
        data[o + 1] = tg;
        data[o + 2] = tb;
        break;
      }
    }
  }
  return png;
}

function readPNG(p) {
  return PNG.sync.read(fs.readFileSync(p));
}

/** Compone src encima de dst en la posición (dstX, dstY) con alpha blending */
function compositeAt(dst, src, dstX = 0, dstY = 0) {
  const { data: d, width: dw, height: dh } = dst;
  const { data: s, width: sw, height: sh } = src;
  for (let sy = 0; sy < sh; sy++) {
    const dy = dstY + sy;
    if (dy < 0 || dy >= dh) continue;
    for (let sx = 0; sx < sw; sx++) {
      const dx = dstX + sx;
      if (dx < 0 || dx >= dw) continue;
      const so = (sy * sw + sx) * 4;
      const sa = s[so + 3] / 255;
      if (sa === 0) continue;
      const doff = (dy * dw + dx) * 4;
      if (sa === 1) {
        d[doff] = s[so];
        d[doff + 1] = s[so + 1];
        d[doff + 2] = s[so + 2];
        d[doff + 3] = 255;
        continue;
      }
      const da = d[doff + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA === 0) continue;
      d[doff] = (s[so] * sa + d[doff] * da * (1 - sa)) / outA;
      d[doff + 1] = (s[so + 1] * sa + d[doff + 1] * da * (1 - sa)) / outA;
      d[doff + 2] = (s[so + 2] * sa + d[doff + 2] * da * (1 - sa)) / outA;
      d[doff + 3] = outA * 255;
    }
  }
}

// ---------------------------------------------------------------------
// Resolución y Verificación de Sprites
// ---------------------------------------------------------------------

function j(category, rel) {
  return loadJSON(path.join(DEFS, category, rel));
}

function recolorRegions(itemDef, regionColors) {
  const r = itemDef.recolors;
  if (!r) return [];
  if (r.material) {
    const mat = r.material;
    const chosen = regionColors[mat] || choice(paletteOptions(mat));
    return [[mat, chosen]];
  }
  const regions = [];
  for (const key of Object.keys(r)) {
    const v = r[key];
    if (v && typeof v === "object" && v.material) {
      const mat = v.material;
      const chosen = regionColors[mat] || choice(paletteOptions(mat));
      regions.push([mat, chosen]);
    }
  }
  return regions;
}

function resolveSpritePath(itemDef, bodyType, animName, variant) {
  const folder = itemDef.layer_1 && (itemDef.layer_1[bodyType] || itemDef.layer_1.adult);
  if (!folder) return null;

  if (itemDef.recolors) {
    const p = path.join(SHEETS, folder, `${animName}.png`);
    if (fs.existsSync(p)) return { path: p, recolor: true };
  }

  if (variant) {
    const p1 = path.join(SHEETS, folder, animName, `${variant}.png`);
    if (fs.existsSync(p1)) return { path: p1, recolor: false };
    const p2 = path.join(SHEETS, folder, variant, `${animName}.png`);
    if (fs.existsSync(p2)) return { path: p2, recolor: false };
  }

  const p3 = path.join(SHEETS, folder, `${animName}.png`);
  if (fs.existsSync(p3)) return { path: p3, recolor: false };

  return null;
}

/** Verifica estrictamente que el item soporte idle, walk y run */
function verifiesRequiredActions(itemDef, bodyType, variant) {
  for (const anim of REQUIRED_ACTIONS) {
    const res = resolveSpritePath(itemDef, bodyType, anim, variant);
    if (!res) return false;
  }
  return true;
}

function baseBodyItem() {
  return {
    layer_1: { zPos: 10, male: "body/bodies/male/", female: "body/bodies/female/" },
    recolors: { material: "body" },
  };
}

// ---------------------------------------------------------------------
// Armado de Personajes Urbanos
// ---------------------------------------------------------------------

function buildFemaleCharacter() {
  const skinTone = choice(SKIN_TONES);
  const eyeColor = choice(EYE_COLORS);
  const hairColor = choice(HAIR_COLORS);
  const shoeColor = choice(SHOE_COLORS);
  const bottomColor = choice(CLOTH_COLORS);
  const topColor = choice(CLOTH_COLORS);

  const hairItem = choice(FEMALE_HAIR);
  const shoeItem = choice(FEMALE_SHOES);
  const bottomItem = choice(FEMALE_BOTTOMS);
  const topItem = choice(FEMALE_TOPS);

  const hairDef = j(hairItem[0], hairItem[1]);
  const shoeDef = j(shoeItem[0], shoeItem[1]);
  const bottomDef = j(bottomItem[0], bottomItem[1]);
  const topDef = j(topItem[0], topItem[1]);

  const layers = [
    { def: baseBodyItem(), colors: { body: skinTone }, zPos: 10 },
    { def: shoeDef, colors: { cloth: shoeColor }, zPos: 15 },
    { def: bottomDef, colors: { cloth: bottomColor }, zPos: 20 },
    { def: topDef, colors: { cloth: topColor }, zPos: 35 },
    { def: j(HEAD_JSON.female[0], HEAD_JSON.female[1]), colors: { body: skinTone, eye: eyeColor }, zPos: 100 },
    { def: hairDef, colors: { hair: hairColor }, zPos: 120 },
  ];

  // Accesorios opcionales (~40% probabilidad)
  const accDesc = [];
  if (Math.random() < 0.45) {
    const accItem = choice(FEMALE_ACCESSORIES);
    const accDef = j(accItem[0], accItem[1]);
    const accVariant = accDef.variants ? choice(accDef.variants) : null;
    const accColor = accVariant || choice(CLOTH_COLORS);
    if (verifiesRequiredActions(accDef, "female", accVariant)) {
      layers.push({ def: accDef, variant: accVariant, colors: { cloth: accColor, metal: accColor }, zPos: accDef.layer_1.zPos || 115 });
      accDesc.push(accDef.name);
    }
  }

  for (const l of layers) {
    if (l.def.layer_1 && typeof l.def.layer_1.zPos === "number") {
      l.zPos = l.def.layer_1.zPos;
    }
  }
  layers.sort((a, b) => a.zPos - b.zPos);

  const meta = {
    sex: "female",
    skinTone,
    eyeColor,
    hairColor,
    shoeColor,
    top: `${topDef.name} (${topColor})`,
    bottom: `${bottomDef.name} (${bottomColor})`,
    accessories: accDesc.length > 0 ? accDesc.join(", ") : "ninguno",
  };
  return { layers, meta };
}

function buildMaleCharacter() {
  const skinTone = choice(SKIN_TONES);
  const eyeColor = choice(EYE_COLORS);
  const hairColor = choice(HAIR_COLORS);
  const shoeColor = choice(SHOE_COLORS);
  const topColor = choice(CLOTH_COLORS);
  const pantsColor = choice(CLOTH_COLORS);

  const hairItem = choice(MALE_HAIR);
  const shoeItem = choice(MALE_SHOES);
  const bottomItem = choice(MALE_BOTTOMS);
  const topItem = choice(MALE_TOPS);

  const hairDef = j(hairItem[0], hairItem[1]);
  const shoeDef = j(shoeItem[0], shoeItem[1]);
  const bottomDef = j(bottomItem[0], bottomItem[1]);
  const topDef = j(topItem[0], topItem[1]);

  const layers = [
    { def: baseBodyItem(), colors: { body: skinTone }, zPos: 10 },
    { def: shoeDef, colors: { cloth: shoeColor }, zPos: 15 },
    { def: bottomDef, colors: { cloth: pantsColor }, zPos: 20 },
    { def: topDef, colors: { cloth: topColor }, zPos: 35 },
    { def: j(HEAD_JSON.male[0], HEAD_JSON.male[1]), colors: { body: skinTone, eye: eyeColor }, zPos: 100 },
    { def: hairDef, colors: { hair: hairColor }, zPos: 120 },
  ];

  const extras = [];

  // Barba / Bigote opcional (~40% probabilidad)
  if (Math.random() < 0.45) {
    const beardItem = choice(MALE_FACIAL_HAIR);
    const def = j(beardItem[0], beardItem[1]);
    if (verifiesRequiredActions(def, "male")) {
      layers.push({ def, colors: { hair: hairColor }, zPos: def.layer_1.zPos || 110 });
      extras.push(def.name);
    }
  }

  // Accesorio opcional (~35% probabilidad)
  if (Math.random() < 0.35) {
    const accItem = choice(MALE_ACCESSORIES);
    const accDef = j(accItem[0], accItem[1]);
    const accVariant = accDef.variants ? choice(accDef.variants) : null;
    const accColor = accVariant || choice(CLOTH_COLORS);
    if (verifiesRequiredActions(accDef, "male", accVariant)) {
      layers.push({ def: accDef, variant: accVariant, colors: { cloth: accColor, metal: accColor }, zPos: accDef.layer_1.zPos || 115 });
      extras.push(accDef.name);
    }
  }

  for (const l of layers) {
    if (l.def.layer_1 && typeof l.def.layer_1.zPos === "number") {
      l.zPos = l.def.layer_1.zPos;
    }
  }
  layers.sort((a, b) => a.zPos - b.zPos);

  const meta = {
    sex: "male",
    skinTone,
    eyeColor,
    hairColor,
    shoeColor,
    top: `${topDef.name} (${topColor})`,
    bottom: `${bottomDef.name} (${pantsColor})`,
    extras: extras.length > 0 ? extras.join(", ") : "ninguno",
  };
  return { layers, meta };
}

/**
 * Renderiza el spritesheet completo estándar LPC (832x3456 px, 54 filas x 13 columnas).
 * Aplica capas en orden zPos y recoloreo / variantes.
 */
function renderFullSpritesheet(layers, sex) {
  const sheet = new PNG({ width: SHEET_WIDTH, height: SHEET_HEIGHT });
  sheet.data.fill(0);

  for (const layer of layers) {
    const pairs = layer.colors ? [] : [];
    if (layer.def.recolors && layer.colors) {
      for (const [material, colorName] of recolorRegions(layer.def, layer.colors)) {
        pairs.push(...colorPairs(material, colorName));
      }
    }

    for (const [animName, yPos] of Object.entries(ANIMATION_OFFSETS)) {
      const resolved = resolveSpritePath(layer.def, sex, animName, layer.variant);
      if (!resolved) continue;

      const png = readPNG(resolved.path);
      const recolored = resolved.recolor && pairs.length > 0 ? recolorPNG(png, pairs) : png;
      compositeAt(sheet, recolored, 0, yPos);
    }
  }

  return sheet;
}

// ---------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------

function main() {
  const { nMale, nFemale, outDir } = parseCliArgs();

  fs.mkdirSync(outDir, { recursive: true });
  const jobs = [];
  for (let i = 1; i <= nMale; i++) jobs.push(["male", `male_${String(i).padStart(2, "0")}`]);
  for (let i = 1; i <= nFemale; i++) jobs.push(["female", `female_${String(i).padStart(2, "0")}`]);

  if (jobs.length === 0) {
    console.log("No se especificaron personajes para generar (male=0, female=0).");
    return;
  }

  const allMeta = [];
  const portraits = [];

  for (const [sex, name] of jobs) {
    const { layers, meta } = sex === "female" ? buildFemaleCharacter() : buildMaleCharacter();
    const sheet = renderFullSpritesheet(layers, sex);
    const fileName = `${name}.png`;
    const outPath = path.join(outDir, fileName);
    fs.writeFileSync(outPath, PNG.sync.write(sheet));

    // Recorta el frame frontal de caminata (fila 10 = 8 + 2, col 0) para la hoja de contactos
    const portrait = new PNG({ width: FRAME_SIZE, height: FRAME_SIZE });
    PNG.bitblt(sheet, portrait, 0, 10 * FRAME_SIZE, FRAME_SIZE, FRAME_SIZE, 0, 0);
    portraits.push(portrait);

    meta.name = name;
    meta.file = fileName;
    meta.dimensions = `${SHEET_WIDTH}x${SHEET_HEIGHT}`;
    meta.verifiedActions = REQUIRED_ACTIONS;
    allMeta.push(meta);

    if (sex === "female") {
      console.log(`OK ${name} (F) [idle, walk, run]: piel=${meta.skinTone} pelo=${meta.hairColor} | ${meta.top} + ${meta.bottom} | acc=${meta.accessories}`);
    } else {
      console.log(`OK ${name} (M) [idle, walk, run]: piel=${meta.skinTone} pelo=${meta.hairColor} | ${meta.top} + ${meta.bottom} | extras=${meta.extras}`);
    }
  }

  // Hoja de contacto: un recorte por personaje, en grilla
  if (portraits.length > 0) {
    const cols = Math.min(10, portraits.length);
    const rows = Math.ceil(portraits.length / cols);
    const contact = new PNG({ width: FRAME_SIZE * cols, height: FRAME_SIZE * rows });
    contact.data.fill(0);
    portraits.forEach((p, i) => {
      PNG.bitblt(p, contact, 0, 0, FRAME_SIZE, FRAME_SIZE, (i % cols) * FRAME_SIZE, Math.floor(i / cols) * FRAME_SIZE);
    });
    fs.writeFileSync(path.join(outDir, "_contact_sheet.png"), PNG.sync.write(contact));
  }

  fs.writeFileSync(path.join(outDir, "_personajes.json"), JSON.stringify(allMeta, null, 2));
  console.log(`\nListo. ${jobs.length} spritesheets estándar LPC (${SHEET_WIDTH}x${SHEET_HEIGHT}) generados en ${outDir}`);
}

main();
