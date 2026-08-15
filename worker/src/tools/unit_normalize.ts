import { Tool, ToolError } from "../lib/types";

/**
 * Deterministic unit normalizer: quantity ({value, unit} or a single string like
 * "3.3 kΩ") → SI canonical value + unit + dimension. Hand-rolled conversion table,
 * zero dependency.
 */

interface UnitDef {
  /** Canonical SI unit symbol for this unit's dimension. */
  toSI: number; // multiply value by this to get SI value
  offset?: number; // additive offset applied AFTER multiply (for temperature)
  dimension: string;
  siUnit: string;
}

// -----------------------------------------------------------------------
// Base tables. Keys are lowercased unit symbols/aliases as they'd appear
// after stripping whitespace, with a few case-sensitive exceptions handled
// separately (e.g. "T" for tesla vs "t" for tonne — we don't support tesla,
// so no conflict here).
// -----------------------------------------------------------------------

const LENGTH: Record<string, number> = {
  m: 1,
  meter: 1,
  meters: 1,
  metre: 1,
  metres: 1,
  km: 1000,
  kilometer: 1000,
  kilometers: 1000,
  cm: 0.01,
  centimeter: 0.01,
  centimeters: 0.01,
  mm: 0.001,
  millimeter: 0.001,
  millimeters: 0.001,
  um: 1e-6,
  micrometer: 1e-6,
  nm: 1e-9,
  nanometer: 1e-9,
  in: 0.0254,
  inch: 0.0254,
  inches: 0.0254,
  ft: 0.3048,
  foot: 0.3048,
  feet: 0.3048,
  yd: 0.9144,
  yard: 0.9144,
  yards: 0.9144,
  mi: 1609.344,
  mile: 1609.344,
  miles: 1609.344,
  nmi: 1852,
  "nautical mile": 1852,
};

const MASS: Record<string, number> = {
  kg: 1,
  kilogram: 1,
  kilograms: 1,
  g: 0.001,
  gram: 0.001,
  grams: 0.001,
  mg: 1e-6,
  milligram: 1e-6,
  milligrams: 1e-6,
  ug: 1e-9,
  microgram: 1e-9,
  t: 1000,
  tonne: 1000,
  tonnes: 1000,
  lb: 0.45359237,
  lbs: 0.45359237,
  pound: 0.45359237,
  pounds: 0.45359237,
  oz: 0.028349523125,
  ounce: 0.028349523125,
  ounces: 0.028349523125,
  st: 6.35029318,
  stone: 6.35029318,
};

const TIME: Record<string, number> = {
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  ms: 0.001,
  millisecond: 0.001,
  milliseconds: 0.001,
  us: 1e-6,
  microsecond: 1e-6,
  ns: 1e-9,
  nanosecond: 1e-9,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
  day: 86400,
  days: 86400,
  week: 604800,
  weeks: 604800,
  year: 31557600, // Julian year
  years: 31557600,
};

const FREQUENCY: Record<string, number> = {
  hz: 1,
  hertz: 1,
  khz: 1e3,
  kilohertz: 1e3,
  mhz: 1e6,
  megahertz: 1e6,
  ghz: 1e9,
  gigahertz: 1e9,
  thz: 1e12,
  terahertz: 1e12,
  rpm: 1 / 60,
};

const VOLTAGE: Record<string, number> = {
  v: 1,
  volt: 1,
  volts: 1,
  mv: 0.001,
  millivolt: 0.001,
  millivolts: 0.001,
  kv: 1000,
  kilovolt: 1000,
  kilovolts: 1000,
  uv: 1e-6,
  microvolt: 1e-6,
};

const CURRENT: Record<string, number> = {
  a: 1,
  amp: 1,
  amps: 1,
  ampere: 1,
  amperes: 1,
  ma: 0.001,
  milliamp: 0.001,
  milliamps: 0.001,
  milliampere: 0.001,
  ua: 1e-6,
  microamp: 1e-6,
  ka: 1000,
  kiloamp: 1000,
};

// Ω/ω (greek omega, upper or lower case) is rewritten to the literal text
// "ohm" by normalizeUnitKey before lookup, so e.g. "kΩ" resolves via "kohm".
const RESISTANCE: Record<string, number> = {
  ohm: 1,
  ohms: 1,
  kohm: 1000,
  kiloohm: 1000,
  megaohm: 1e6,
  milliohm: 0.001,
  gohm: 1e9,
  gigaohm: 1e9,
};

const CAPACITANCE: Record<string, number> = {
  f: 1,
  farad: 1,
  farads: 1,
  mf: 0.001,
  millifarad: 0.001,
  uf: 1e-6,
  microfarad: 1e-6,
  "µf": 1e-6,
  nf: 1e-9,
  nanofarad: 1e-9,
  pf: 1e-12,
  picofarad: 1e-12,
};

const POWER: Record<string, number> = {
  w: 1,
  watt: 1,
  watts: 1,
  mw: 0.001,
  milliwatt: 0.001,
  milliwatts: 0.001,
  kw: 1000,
  kilowatt: 1000,
  kilowatts: 1000,
  megawatt: 1e6,
  mgw: 1e6,
  gw: 1e9,
  gigawatt: 1e9,
  hp: 745.6998715822702,
  horsepower: 745.6998715822702,
};

const ENERGY: Record<string, number> = {
  j: 1,
  joule: 1,
  joules: 1,
  kj: 1000,
  kilojoule: 1000,
  kilojoules: 1000,
  mj: 1e6,
  megajoule: 1e6,
  wh: 3600,
  "watt-hour": 3600,
  kwh: 3.6e6,
  "kilowatt-hour": 3.6e6,
  mwh: 3.6e9,
  cal: 4.184,
  calorie: 4.184,
  calories: 4.184,
  kcal: 4184,
  kilocalorie: 4184,
  kilocalories: 4184,
  ev: 1.602176634e-19,
  electronvolt: 1.602176634e-19,
  btu: 1055.05585262,
};

// Data size: canonical SI unit is "bit". Byte = 8 bits. SI prefixes are
// decimal (1000^n); IEC prefixes are binary (1024^n).
const DATA_SIZE: Record<string, number> = {
  bit: 1,
  bits: 1,
  b: 1, // "b" (lowercase) = bit, per common engineering convention
  byte: 8,
  bytes: 8,
  kb: 8_000,
  kilobit: 8_000,
  kib: 8 * 1024,
  kibibit: 8 * 1024,
  kilobyte: 8_000, // "kilobyte" spelled out defaults to decimal
  kilobytes: 8_000,
  "kb(byte)": 8_000,
  mb: 8_000_000,
  megabit: 8_000_000,
  mib: 8 * 1024 * 1024,
  mebibit: 8 * 1024 * 1024,
  megabyte: 8_000_000,
  megabytes: 8_000_000,
  gb: 8_000_000_000,
  gigabit: 8_000_000_000,
  gib: 8 * 1024 * 1024 * 1024,
  gibibit: 8 * 1024 * 1024 * 1024,
  gigabyte: 8_000_000_000,
  gigabytes: 8_000_000_000,
  tb: 8_000_000_000_000,
  terabit: 8_000_000_000_000,
  tib: 8 * 1024 * 1024 * 1024 * 1024,
  tebibit: 8 * 1024 * 1024 * 1024 * 1024,
  terabyte: 8_000_000_000_000,
  terabytes: 8_000_000_000_000,
};
// Explicit byte-based IEC/SI multiples (KB/MB/... as bytes, not bits) — these
// need case-sensitive symbols so they're layered on top after lowercase lookup
// fails; see byteMultiples below.
const DATA_SIZE_BYTES_CASE_SENSITIVE: Record<string, number> = {
  KB: 8 * 1000,
  MB: 8 * 1000 * 1000,
  GB: 8 * 1000 * 1000 * 1000,
  TB: 8 * 1000 * 1000 * 1000 * 1000,
  KiB: 8 * 1024,
  MiB: 8 * 1024 * 1024,
  GiB: 8 * 1024 * 1024 * 1024,
  TiB: 8 * 1024 * 1024 * 1024 * 1024,
};

const SPEED: Record<string, number> = {
  "m/s": 1,
  mps: 1,
  "meter/second": 1,
  "meters/second": 1,
  "km/h": 1 / 3.6,
  kmh: 1 / 3.6,
  kph: 1 / 3.6,
  "kilometers/hour": 1 / 3.6,
  mph: 0.44704,
  "miles/hour": 0.44704,
  knot: 0.5144444444444445,
  knots: 0.5144444444444445,
  kn: 0.5144444444444445,
  "ft/s": 0.3048,
  fps: 0.3048,
};

const PRESSURE: Record<string, number> = {
  pa: 1,
  pascal: 1,
  pascals: 1,
  kpa: 1000,
  kilopascal: 1000,
  mpa: 1e6,
  megapascal: 1e6,
  bar: 100_000,
  mbar: 100,
  millibar: 100,
  atm: 101_325,
  atmosphere: 101_325,
  atmospheres: 101_325,
  psi: 6894.757293168361,
  torr: 133.32236842105263,
  mmhg: 133.32236842105263,
};

interface Dimension {
  name: string;
  siUnit: string;
  table: Record<string, number>;
  caseSensitive?: Record<string, number>;
}

const DIMENSIONS: Dimension[] = [
  { name: "length", siUnit: "m", table: LENGTH },
  { name: "mass", siUnit: "kg", table: MASS },
  { name: "time", siUnit: "s", table: TIME },
  { name: "frequency", siUnit: "Hz", table: FREQUENCY },
  { name: "voltage", siUnit: "V", table: VOLTAGE },
  { name: "current", siUnit: "A", table: CURRENT },
  { name: "resistance", siUnit: "ohm", table: RESISTANCE },
  { name: "capacitance", siUnit: "F", table: CAPACITANCE },
  { name: "power", siUnit: "W", table: POWER },
  { name: "energy", siUnit: "J", table: ENERGY },
  {
    name: "data_size",
    siUnit: "bit",
    table: DATA_SIZE,
    caseSensitive: DATA_SIZE_BYTES_CASE_SENSITIVE,
  },
  { name: "speed", siUnit: "m/s", table: SPEED },
  { name: "pressure", siUnit: "Pa", table: PRESSURE },
];

const SUPPORTED_DIMENSIONS = DIMENSIONS.map((d) => d.name).concat("temperature");

// Temperature needs offsets, handled separately.
function normalizeTemperature(value: number, unitRaw: string): { siValue: number; siUnit: string } | null {
  const u = unitRaw.toLowerCase().replace(/[.\s]/g, "");
  if (["c", "celsius", "centigrade", "°c", "degc"].includes(u)) {
    return { siValue: value + 273.15, siUnit: "K" };
  }
  if (["f", "fahrenheit", "°f", "degf"].includes(u)) {
    return { siValue: ((value - 32) * 5) / 9 + 273.15, siUnit: "K" };
  }
  if (["k", "kelvin", "°k", "degk"].includes(u)) {
    return { siValue: value, siUnit: "K" };
  }
  return null;
}

/** Strip a leading degree sign / "deg" prefix, normalize whitespace/case for lookup. */
function normalizeUnitKey(unit: string): string {
  return unit
    .trim()
    .replace(/^°/, "")
    .replace(/[ΩΏωώ]/g, "ohm") // greek omega (upper/lower, with/without accent) reads as "ohm"
    .toLowerCase();
}

/** Parse a single quantity string like "3.3 kΩ", "45 mph", "2.5GHz" into {value, unit}. */
function parseQuantityString(s: string): { value: number; unit: string } {
  const trimmed = s.trim();
  const m = trimmed.match(/^([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([^\d]*)$/);
  if (!m || m[2].trim().length === 0) {
    throw new ToolError(
      `could not parse quantity string "${s}": expected a leading number followed by a unit, e.g. "3.3 kΩ"`,
      422
    );
  }
  const value = Number(m[1]);
  const unit = m[2].trim();
  if (!Number.isFinite(value)) {
    throw new ToolError(`could not parse numeric value from "${s}"`, 422);
  }
  return { value, unit };
}

function convert(value: number, unitRaw: string): { siValue: number; siUnit: string; dimension: string } {
  if (typeof unitRaw !== "string" || unitRaw.trim().length === 0) {
    throw new ToolError("unit must be a non-empty string", 422);
  }

  // Temperature first (has offsets, handled outside the linear tables).
  const temp = normalizeTemperature(value, unitRaw);
  if (temp) {
    return { siValue: temp.siValue, siUnit: temp.siUnit, dimension: "temperature" };
  }

  // Case-sensitive data-size byte multiples (KB/MB/GB/TB/KiB/MiB/GiB/TiB) —
  // try exact match before falling through to the lowercase tables.
  const trimmedUnit = unitRaw.trim();
  const dataDim = DIMENSIONS.find((d) => d.name === "data_size")!;
  if (dataDim.caseSensitive && trimmedUnit in dataDim.caseSensitive) {
    const bits = dataDim.caseSensitive[trimmedUnit];
    return { siValue: value * bits, siUnit: "bit", dimension: "data_size" };
  }

  const key = normalizeUnitKey(unitRaw);
  for (const dim of DIMENSIONS) {
    if (key in dim.table) {
      return { siValue: value * dim.table[key], siUnit: dim.siUnit, dimension: dim.name };
    }
  }

  throw new ToolError(
    `unrecognized unit "${unitRaw}". Supported dimensions: ${SUPPORTED_DIMENSIONS.join(", ")}. ` +
      `See the tool description for the exact unit symbols/aliases supported per dimension.`,
    422
  );
}

export const unit_normalize: Tool = {
  name: "unit_normalize",
  description:
    "Convert a physical quantity to its SI canonical value, unit, and dimension. Input " +
    "either {value: number, unit: string} or {quantity: string} (a single string like " +
    "'3.3 kΩ', '45 mph', '2.5GHz'). Output: {value, unit, dimension, input_value, " +
    "input_unit}. Supported dimensions and SI targets: length (m), mass (kg), time (s), " +
    "temperature (K; accepts C/F/K), frequency (Hz), voltage (V), current (A), " +
    "resistance (ohm), capacitance (F), power (W), energy (J), data_size (bit; SI " +
    "decimal prefixes kb/mb/gb/tb AND IEC binary KiB/MiB/GiB/TiB, byte=8 bit), speed " +
    "(m/s), pressure (Pa). Hand-rolled conversion table, no dependency, deterministic, " +
    "no LLM. Unknown or unparseable units throw a 422 listing supported dimensions.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      value: { type: "number", description: "Numeric magnitude (use with 'unit')." },
      unit: { type: "string", description: "Unit symbol or name, e.g. 'kΩ', 'mph', 'GHz' (use with 'value')." },
      quantity: {
        type: "string",
        description: "A single string combining value and unit, e.g. '3.3 kΩ'. Alternative to value+unit.",
      },
    },
  },
  example: {
    input: { quantity: "3.3 kΩ" },
    output: {
      value: 3300,
      unit: "ohm",
      dimension: "resistance",
      input_value: 3.3,
      input_unit: "kΩ",
    },
  },
  async handler(input: { value?: number; unit?: string; quantity?: string }) {
    const bodyStr = JSON.stringify(input ?? {});
    if (bodyStr.length > 1_000_000) {
      throw new ToolError("input exceeds 1MB limit", 413);
    }

    let value: number;
    let unit: string;

    if (typeof input.quantity === "string") {
      const parsed = parseQuantityString(input.quantity);
      value = parsed.value;
      unit = parsed.unit;
    } else if (typeof input.value === "number" && typeof input.unit === "string") {
      value = input.value;
      unit = input.unit;
    } else {
      throw new ToolError(
        "provide either {quantity: string} or {value: number, unit: string}",
        422
      );
    }

    if (!Number.isFinite(value)) {
      throw new ToolError("value must be a finite number", 422);
    }

    const result = convert(value, unit);

    return {
      value: result.siValue,
      unit: result.siUnit,
      dimension: result.dimension,
      input_value: value,
      input_unit: unit,
    };
  },
};
