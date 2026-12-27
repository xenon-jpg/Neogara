export const GRID_W = 240;
export const GRID_H = 106;
export const CELL_W = 5;
export const CELL_H = 7;
// Keep the logical ASCII grid intact, but rasterize its glyphs at 2× resolution.
// This preserves the composition while avoiding chunky edges on high-DPI screens.
export const CANVAS_SCALE = 2;
export const TARGET_FPS = 60;
export const TEXTURE_SIZE = 512;
export const XEROX_GLYPH_POOL = " .',:;~+-=*x%&$8S#MW@";

export type CrimsonFrame = {
  charIndices: Int32Array;
  fg: Uint8Array;
  bg: Uint8Array;
};

export interface CrimsonEyeLayout {
  eyeScale?: number;
  eyeCenterX?: number;
  eyeCenterY?: number;
  sideEffects?: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction > 0.5) return floor + 1;
  if (fraction < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Deterministic integer lattice hash, equivalent to the source's 32-bit hash. */
export function hash2d(ix: number, iy: number, seed: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177) | 0;
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967295;
}

export function valueNoise2d(x: number, y: number, seed = 0, periodX?: number): number {
  let ix0 = Math.floor(x);
  const iy0 = Math.floor(y);
  const fx = x - ix0;
  const fy = y - iy0;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  let ix1 = ix0 + 1;
  const iy1 = iy0 + 1;
  if (periodX !== undefined) {
    ix0 = mod(ix0, periodX);
    ix1 = mod(ix1, periodX);
  }
  const v00 = hash2d(ix0, iy0, seed);
  const v10 = hash2d(ix1, iy0, seed);
  const v01 = hash2d(ix0, iy1, seed);
  const v11 = hash2d(ix1, iy1, seed);
  return (v00 + ux * (v10 - v00)) * (1 - uy) + (v01 + ux * (v11 - v01)) * uy;
}

export function fbm2d(
  x: number,
  y: number,
  octaves = 5,
  seed = 42,
  lacunarity = 2,
  gain = 0.5,
  periodX?: number,
): number {
  let total = 0;
  let amplitude = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  let px = periodX;
  for (let octave = 0; octave < octaves; octave += 1) {
    total += amplitude * valueNoise2d(fx, fy, seed + octave * 31, px);
    norm += amplitude;
    fx *= lacunarity;
    fy *= lacunarity;
    if (px !== undefined) px = Math.round(px * lacunarity);
    amplitude *= gain;
  }
  return total / Math.max(norm, 1e-6);
}

function sample2d(texture: Float32Array, u: number, v: number): number {
  const n = TEXTURE_SIZE;
  const px = clamp(u, 0, 1) * (n - 1.001);
  const py = clamp(v, 0, 1) * (n - 1.001);
  const x0 = Math.trunc(px);
  const y0 = Math.trunc(py);
  const fx = px - x0;
  const fy = py - y0;
  const c00 = texture[y0 * n + x0];
  const c10 = texture[y0 * n + x0 + 1];
  const c01 = texture[(y0 + 1) * n + x0];
  const c11 = texture[(y0 + 1) * n + x0 + 1];
  return (c00 + fx * (c10 - c00)) * (1 - fy) + (c01 + fx * (c11 - c01)) * fy;
}

function sampleIris(texture: Float32Array, u: number, v: number, out: Float32Array): void {
  const n = TEXTURE_SIZE;
  const px = clamp(u, 0, 1) * (n - 1.001);
  const py = clamp(v, 0, 1) * (n - 1.001);
  const x0 = Math.trunc(px);
  const y0 = Math.trunc(py);
  const fx = px - x0;
  const fy = py - y0;
  const i00 = (y0 * n + x0) * 3;
  const i10 = (y0 * n + x0 + 1) * 3;
  const i01 = ((y0 + 1) * n + x0) * 3;
  const i11 = ((y0 + 1) * n + x0 + 1) * 3;
  for (let channel = 0; channel < 3; channel += 1) {
    const c00 = texture[i00 + channel];
    const c10 = texture[i10 + channel];
    const c01 = texture[i01 + channel];
    const c11 = texture[i11 + channel];
    out[channel] = (c00 + fx * (c10 - c00)) * (1 - fy) + (c01 + fx * (c11 - c01)) * fy;
  }
}

function makeIrisTexture(): Float32Array {
  const n = TEXTURE_SIZE;
  const texture = new Float32Array(n * n * 3);
  for (let y = 0; y < n; y += 1) {
    const ty = -0.5 + y / (n - 1);
    for (let x = 0; x < n; x += 1) {
      const tx = -0.5 + x / (n - 1);
      const rad = Math.hypot(tx, ty) * 2;
      const angle = Math.atan2(ty, tx);
      const angleU = (angle + Math.PI) / (Math.PI * 2);
      const nPetals = fbm2d(angleU * 11, rad * 2, 4, 37, 2, 0.5, 11);
      const nCrypts = fbm2d(angleU * 26, rad * 4.2, 4, 91, 2, 0.5, 26);
      const nFibers = fbm2d(angleU * 84, rad * 6.5, 4, 173, 2, 0.5, 84);
      const nMicro = fbm2d(angleU * 168, rad * 10, 3, 251, 2, 0.5, 168);
      const spokesFine = 0.5 + 0.5 * Math.sin(angle * 128 + (nCrypts - 0.5) * 5);
      const spokesMed = 0.5 + 0.5 * Math.sin(angle * 54 - (nFibers - 0.5) * 3.5);
      const rings = 0.5 + 0.5 * Math.sin(rad * 80 + (nMicro - 0.5) * 2.8);
      let fiberTone = 0.30 + 0.30 * nFibers + 0.22 * spokesFine + 0.10 * spokesMed + 0.08 * rings;
      const cryptPits = clamp((0.38 - nCrypts) * 3.4, 0, 1) * Math.exp(-Math.pow((rad - 0.56) / 0.22, 2));
      fiberTone = clamp(fiberTone * (1 - 0.55 * cryptPits), 0.12, 1);
      const petalReach = 0.36 + 0.34 * Math.pow(nPetals, 0.92) + 0.15 * (nCrypts - 0.5);
      const wedgeRed = clamp((petalReach - rad) / 0.135, 0, 1);
      const islandRed = clamp((nCrypts - 0.57) * 3.6, 0, 1) * clamp((0.83 - rad) / 0.16, 0, 1);
      const crimson = clamp(Math.max(wedgeRed, islandRed * 0.92), 0, 1);
      const deepBurgundy = clamp((nMicro - 0.45) * 2.2, 0, 1) * crimson;
      const white = 55 + fiberTone * 200;
      const redR = (85 + fiberTone * 155) * (1 - 0.32 * deepBurgundy);
      const redGb = Math.max(0, fiberTone - 0.58) * 95 * (1 - crimson * 0.5);
      let r = white * (1 - crimson) + redR * crimson;
      let gb = white * (1 - crimson) + redGb * crimson;
      let gl = clamp(0.24 + 0.74 * fiberTone - 0.18 * deepBurgundy, 0.10, 0.98);
      const limbusFade = 1 - clamp((rad - 0.875) / 0.042, 0, 1);
      r *= limbusFade;
      gb *= limbusFade;
      gl *= limbusFade;
      const index = (y * n + x) * 3;
      texture[index] = clamp(r, 0, 255);
      texture[index + 1] = clamp(gb, 0, 255);
      texture[index + 2] = gl;
    }
  }
  return texture;
}

function makeScleraTextures(): { mottle: Float32Array; veins: Float32Array } {
  const n = TEXTURE_SIZE;
  const mottle = new Float32Array(n * n);
  const veins = new Float32Array(n * n);
  for (let y = 0; y < n; y += 1) {
    const ty = -1 + (2 * y) / (n - 1);
    for (let x = 0; x < n; x += 1) {
      const tx = -1 + (2 * x) / (n - 1);
      const rad = Math.hypot(tx, ty);
      const angleU = (Math.atan2(ty, tx) + Math.PI) / (Math.PI * 2);
      const m = fbm2d(tx * 6.5 + 1.7, ty * 8.5 - 2.3, 5, 503);
      const fine = fbm2d(tx * 18 - 3.1, ty * 20 + 1.4, 3, 577);
      const veinField = fbm2d(angleU * 24 + (m - 0.5) * 2, rad * 4.8, 4, 619, 2, 0.5, 24);
      const index = y * n + x;
      mottle[index] = 0.72 * m + 0.28 * fine;
      veins[index] = Math.pow(clamp(1 - Math.abs(veinField - 0.5) * 14.5, 0, 1), 2.2);
    }
  }
  return { mottle, veins };
}

export class CrimsonEyeRenderer {
  readonly numChars: number;
  readonly aspect: number;
  private readonly sx: Float32Array;
  private readonly sy: Float32Array;
  private readonly bgWoodcut: Float32Array;
  private readonly bgClump: Float32Array;
  private readonly bgHash: Float32Array;
  private readonly rowScanGap: Float32Array;
  private readonly irisTexture: Float32Array;
  private readonly scleraMottle: Float32Array;
  private readonly scleraVeins: Float32Array;
  private readonly charIndices: Int32Array;
  private readonly fg: Uint8Array;
  private readonly bg: Uint8Array;
  private readonly irisSample = new Float32Array(3);
  private readonly columnBackgroundX = new Float64Array(GRID_W);
  private readonly columnX = new Float64Array(GRID_W);
  private readonly columnU = new Float64Array(GRID_W);
  private readonly columnSin = new Float64Array(GRID_W);
  private readonly columnYClosed = new Float64Array(GRID_W);
  private readonly columnYUpperRest = new Float64Array(GRID_W);
  private readonly columnYLowerRest = new Float64Array(GRID_W);
  private readonly columnYUpper = new Float64Array(GRID_W);
  private readonly columnYLower = new Float64Array(GRID_W);
  private readonly columnLashLength = new Float64Array(GRID_W);
  private readonly columnDxOut = new Float64Array(GRID_W);
  private readonly columnSideMask = new Float64Array(GRID_W);
  private readonly columnBlX = new Float64Array(GRID_W);
  private readonly columnRightX = new Float64Array(GRID_W);
  private readonly columnTopLeftX = new Float64Array(GRID_W);
  private readonly columnInXSpan = new Uint8Array(GRID_W);
  private readonly rowBackgroundY = new Float64Array(GRID_H);
  private readonly rowY = new Float64Array(GRID_H);
  private readonly rowBlY = new Float64Array(GRID_H);
  private readonly rowRightY = new Float64Array(GRID_H);
  private readonly rowTopLeftY = new Float64Array(GRID_H);

  constructor(numChars: number, aspect: number) {
    this.numChars = numChars;
    this.aspect = aspect;
    const count = GRID_W * GRID_H;
    this.sx = new Float32Array(count);
    this.sy = new Float32Array(count);
    this.bgWoodcut = new Float32Array(count);
    this.bgClump = new Float32Array(count);
    this.bgHash = new Float32Array(count);
    this.rowScanGap = new Float32Array(count);
    for (let row = 0; row < GRID_H; row += 1) {
      const y = -1 + (2 * row) / (GRID_H - 1);
      for (let col = 0; col < GRID_W; col += 1) {
        const x = -aspect + (2 * aspect * col) / (GRID_W - 1);
        const index = row * GRID_W + col;
        this.sx[index] = x;
        this.sy[index] = y;
        this.bgWoodcut[index] = fbm2d(x * 3.2 + 2.1, y * 16 - 1.4, 4, 811);
        this.bgClump[index] = fbm2d(x * 2.6 - 3.7, y * 3.3 + 0.9, 4, 929);
        this.bgHash[index] = hash2d(col, row, 1337);
        this.rowScanGap[index] = hash2d(0, row, 404);
      }
    }
    this.irisTexture = makeIrisTexture();
    const sclera = makeScleraTextures();
    this.scleraMottle = sclera.mottle;
    this.scleraVeins = sclera.veins;
    this.charIndices = new Int32Array(count);
    this.fg = new Uint8Array(count * 3);
    this.bg = new Uint8Array(count);
  }

  renderFrame(
    t: number,
    yaw: number,
    pitch: number,
    pupilScale: number,
    lidOpen: number,
    threat: number,
    glitch = 0,
    layout: CrimsonEyeLayout = {},
  ): CrimsonFrame {
    const offsetX = glitch > 0.06 ? 0.007 * glitch * Math.sin(t * 63) : 0;
    const offsetY = glitch > 0.06 ? 0.005 * glitch * Math.cos(t * 51) : 0;
    const eyeScale = Math.max(0.1, layout.eyeScale ?? 1);
    const eyeCenterX = layout.eyeCenterX ?? 0;
    const eyeCenterY = layout.eyeCenterY ?? 0;
    const sideEffects = layout.sideEffects === true;
    const xLeft = -0.92 * this.aspect;
    const xRight = 0.91 * this.aspect;
    const yLeft = -0.25;
    const yRight = 0.33;
    const sphereRadius = 1.38;
    const irisSinRadius = 0.595;
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);
    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    const openK = clamp(lidOpen / 0.86, 0, 1.05);
    const closeAmount = clamp(1 - openK, 0, 1);
    const sphereRadiusSq = sphereRadius * sphereRadius;
    const eyeWidth = xRight - xLeft;
    const eyeHeight = yRight - yLeft;
    const pupilRadius = clamp(0.46 * pupilScale, 0.24, 0.62);
    const pupilWarpScale = 1 / Math.max(0.48, pupilScale);

    // The eye's horizontal shape and the side-effect X factors are column-only.
    // Cache them per frame instead of repeating transcendental math for every row.
    for (let col = 0; col < GRID_W; col += 1) {
      const backgroundX = this.sx[col] + offsetX;
      const x = (backgroundX - eyeCenterX) / eyeScale;
      const uRaw = (x - xLeft) / eyeWidth;
      const inXSpan = uRaw >= 0 && uRaw <= 1;
      const u = clamp(uRaw, 0, 1);
      const yAxis = yLeft + eyeHeight * u;
      const sSin = Math.max(0, Math.sin(u * Math.PI));
      const upperShape = Math.pow(sSin, 0.88) * (1 + 0.26 * (0.40 - u));
      const lowerShape = Math.pow(sSin, 1.02) * (1 + 0.24 * (u - 0.44));
      const yClosed = yAxis + 0.08 * lowerShape;
      const yUpperRest = yClosed - 0.65 * upperShape;
      const yLowerRest = yClosed + 0.61 * lowerShape;
      const dxOut = x < xLeft ? (xLeft - x) * 0.7 : x > xRight ? (x - xRight) * 0.7 : 0;
      const sideMask = sideEffects
        ? clamp((Math.abs(backgroundX) / this.aspect - 0.38) / 0.42, 0, 1)
        : 1;

      this.columnBackgroundX[col] = backgroundX;
      this.columnX[col] = x;
      this.columnU[col] = u;
      this.columnSin[col] = sSin;
      this.columnYClosed[col] = yClosed;
      this.columnYUpperRest[col] = yUpperRest;
      this.columnYLowerRest[col] = yLowerRest;
      this.columnYUpper[col] = yClosed - 0.65 * upperShape * openK;
      this.columnYLower[col] = yClosed + 0.61 * lowerShape * (0.06 + 0.94 * openK);
      this.columnLashLength[col] = (0.045 + 0.055 * Math.pow(u, 0.7)) * Math.pow(sSin, 0.6);
      this.columnDxOut[col] = dxOut;
      this.columnSideMask[col] = sideMask;
      this.columnInXSpan[col] = inXSpan ? 1 : 0;

      if (sideEffects) {
        this.columnBlX[col] = Math.exp(-Math.pow((backgroundX + this.aspect * 0.88) / 0.42, 2));
        this.columnRightX[col] = Math.exp(-Math.pow((backgroundX - this.aspect * 0.90) / 0.38, 2));
        this.columnTopLeftX[col] = Math.exp(-Math.pow((backgroundX + this.aspect * 0.82) / 0.36, 2));
      } else {
        this.columnBlX[col] = Math.exp(-Math.pow((backgroundX + 0.78) / 0.78, 2));
        this.columnTopLeftX[col] = Math.exp(-Math.pow((backgroundX + 1.38) / 0.34, 2));
      }
    }

    // The Y factors are row-only as well, so the hot loop becomes multiplications.
    for (let row = 0; row < GRID_H; row += 1) {
      const backgroundY = this.sy[row * GRID_W] + offsetY;
      this.rowBackgroundY[row] = backgroundY;
      this.rowY[row] = (backgroundY - eyeCenterY) / eyeScale;
      if (sideEffects) {
        this.rowBlY[row] = Math.exp(-Math.pow((backgroundY - 0.10) / 0.62, 2));
        this.rowRightY[row] = Math.exp(-Math.pow((backgroundY - 0.22) / 0.62, 2));
        this.rowTopLeftY[row] = Math.exp(-Math.pow((backgroundY + 0.62) / 0.38, 2));
      } else {
        this.rowBlY[row] = Math.exp(-Math.pow((backgroundY - 0.69) / 0.34, 2));
        this.rowRightY[row] = Math.exp(-Math.pow((backgroundY - 0.02) / 0.40, 2));
        this.rowTopLeftY[row] = Math.exp(-Math.pow((backgroundY + 0.72) / 0.34, 2));
      }
    }

    for (let row = 0; row < GRID_H; row += 1) {
      for (let col = 0; col < GRID_W; col += 1) {
        const index = row * GRID_W + col;
        const backgroundX = this.columnBackgroundX[col];
        const backgroundY = this.rowBackgroundY[row];
        const x = this.columnX[col];
        const y = this.rowY[row];
        const inXSpan = this.columnInXSpan[col] === 1;
        const u = this.columnU[col];
        const sSin = this.columnSin[col];
        const yClosed = this.columnYClosed[col];
        const yUpperRest = this.columnYUpperRest[col];
        const yLowerRest = this.columnYLowerRest[col];
        const yUpper = this.columnYUpper[col];
        const yLower = this.columnYLower[col];
        const aperture = inXSpan && openK > 0.025 && y >= yUpper && y <= yLower;
        const dyOut = y < yUpperRest ? yUpperRest - y : y > yLowerRest ? y - yLowerRest : 0;
        const dxOut = this.columnDxOut[col];
        const distFromEye = Math.hypot(dxOut, dyOut);
        const woodcut = this.bgWoodcut[index];
        const clump = this.bgClump[index];
        const hash = this.bgHash[index];
        const scanGap = this.rowScanGap[index];
        const shimmer = 0.5 + 0.5 * Math.sin(hash * 22 + t * 1.6 + backgroundX * 2.3 - backgroundY * 1.7);
        const sideMask = this.columnSideMask[col];
        const orbitalAo = 0.22 + 0.78 * Math.pow(clamp(distFromEye / 0.26, 0, 1), 0.85);
        const cloudMix = 0.52 * clump + 0.34 * woodcut + 0.14 * hash + 0.04 * (shimmer - 0.5);
        const crimsonFog = clamp((cloudMix - 0.19) * 1.55, 0, 1) * orbitalAo * sideMask;
        let bgRed = clamp(crimsonFog * (18 + 5 * threat), 0, 24);
        let fgR = crimsonFog * (54 + 78 * Math.pow(crimsonFog, 1.25));
        let fgGb = crimsonFog * 6;
        let fgB = fgGb;
        let glyphValue = crimsonFog * (0.20 + 0.34 * woodcut);
        const lidSkin = 0.55 + 0.45 * woodcut;

        const dyAbove = yUpperRest - y;
        if (inXSpan && dyAbove > 0.015 && dyAbove < 0.24) {
          const v = clamp((dyAbove - 0.015) / 0.225, 0, 1);
          const swell = Math.pow(Math.sin(v * Math.PI), 0.9) * Math.pow(sSin, 0.55);
          const creaseDip = 1 - 0.58 * Math.exp(-Math.pow((v - 0.72) / 0.14, 2));
          const lidValue = swell * creaseDip * lidSkin;
          fgR = Math.max(fgR, lidValue * 82);
          fgGb = Math.max(fgGb, lidValue * 16);
          fgB = fgGb;
          bgRed = Math.max(bgRed, lidValue * 14);
          glyphValue = Math.max(glyphValue, lidValue * 0.36);
        }

        const dyBelow = y - yLowerRest;
        if (inXSpan && dyBelow > 0.010 && dyBelow < 0.18) {
          const v = clamp((dyBelow - 0.010) / 0.170, 0, 1);
          const rimCatch = Math.exp(-Math.pow((v - 0.18) / 0.18, 2)) * Math.pow(sSin, 0.65) * lidSkin;
          fgR = Math.max(fgR, rimCatch * 96);
          fgGb = Math.max(fgGb, rimCatch * 26);
          fgB = fgGb;
          bgRed = Math.max(bgRed, rimCatch * 12);
          glyphValue = Math.max(glyphValue, rimCatch * 0.40);
        }

        const dyLash = yUpper - y;
        const lashLength = this.columnLashLength[col];
        if (inXSpan && openK > 0.15 && dyLash > 0 && dyLash < lashLength) {
          const lashT = clamp(dyLash / Math.max(lashLength, 1e-3), 0, 1);
          const lashWave = 0.5 + 0.5 * Math.sin((u + (u - 0.35) * 0.12 * lashT) * 76 * Math.PI);
          const lashFeather = clamp((lashWave - 0.45) * 1.8, 0, 1) * (1 - lashT);
          const lashAttenuation = 1 - 0.72 * lashFeather;
          fgR *= lashAttenuation;
          fgGb *= lashAttenuation;
          fgB = fgGb;
          glyphValue *= 0.35 + 0.65 * lashAttenuation;
        }

        const haloKeep = clamp((distFromEye - 0.07) / 0.16, 0, 1) * sideMask;
        const blZone = sideEffects
          ? this.columnBlX[col] * this.rowBlY[row] * sideMask
          : this.columnBlX[col] * this.rowBlY[row]
            * clamp((distFromEye - 0.11) / 0.08, 0, 1);
        let rightZone: number;
        if (sideEffects) {
          rightZone = this.columnRightX[col] * this.rowRightY[row] * sideMask;
        } else {
          const diagonalWing = (backgroundX - 1.10) * 0.68 - (backgroundY + 0.04) * 0.73;
          rightZone = Math.exp(-Math.pow(diagonalWing / 0.20, 2))
            * this.rowRightY[row]
            * clamp((distFromEye - 0.05) / 0.06, 0, 1)
            * (backgroundX > 0.68 ? 1 : 0);
        }
        const topLeftZone = sideEffects
          ? this.columnTopLeftX[col] * this.rowTopLeftY[row] * sideMask
          : this.columnTopLeftX[col] * this.rowTopLeftY[row];
        const xeroxEnvironment = clamp(blZone * 1.18 + rightZone * 1.28 + topLeftZone * 1.18, 0, 1.3);
        const woodcutBars = (0.60 * woodcut + 0.28 * clump + 0.12 * scanGap) * xeroxEnvironment;
        const whiteXerox = woodcutBars > 0.46 && hash > 0.20;
        const topSuppress = !sideEffects && backgroundY < -0.44 && backgroundX > -1.05 ? 0.88 : 1;
        const fleckValue = (woodcut * 0.56 + hash * 0.44 + 0.02 * shimmer) * topSuppress;
        const whiteDust = haloKeep > 0.52 && fleckValue > 0.945;
        const redDust = haloKeep > 0.32 && !whiteXerox && !whiteDust && fleckValue > 0.865;
        if (whiteXerox || whiteDust) {
          const shade = 195 + 55 * hash;
          fgR = shade;
          fgGb = shade * 0.98;
          fgB = fgGb;
          glyphValue = clamp(0.68 + 0.28 * hash, 0, 0.96);
        } else if (redDust) {
          fgR = 115;
          fgGb = 10;
          fgB = 10;
          glyphValue = clamp(0.32 + 0.28 * hash, 0, 0.62);
        }

        if (closeAmount > 0.02) {
          const lidSweep = inXSpan && y >= yUpperRest && y < yUpper - 0.018;
          if (lidSweep) {
            const v = clamp((y - yUpperRest) / Math.max(0.03, yUpper - yUpperRest), 0, 1);
            const lidCurve = Math.sin(v * Math.PI) * Math.pow(sSin, 0.5) * Math.pow(closeAmount, 1.2);
            const lidGrain = lidCurve * (0.45 + 0.55 * woodcut);
            fgR = lidGrain * 95;
            fgGb = lidGrain * 8;
            fgB = fgGb;
            bgRed = lidGrain * 12;
            glyphValue = lidGrain * 0.40;
          }
          if (openK <= 0.06) {
            const seam = inXSpan && Math.abs(y - yClosed) < 0.016;
            if (seam) {
              fgR = 85 * sSin;
              fgGb = 8 * sSin;
              fgB = fgGb;
              glyphValue = 0.34 * sSin;
            }
          }
        }

        if (aperture) {
          fgR = 0;
          fgGb = 0;
          fgB = 0;
          bgRed = 0;
          glyphValue = 0;
        }

        const r2 = x * x + y * y;
        const onSphere = aperture && r2 < sphereRadiusSq;
        if (onSphere) {
          const z = Math.sqrt(Math.max(0, sphereRadiusSq - r2));
          const nx = x / sphereRadius;
          const ny = y / sphereRadius;
          const nz = z / sphereRadius;
          const ly = ny * cosPitch - nz * sinPitch;
          const z1 = ny * sinPitch + nz * cosPitch;
          const lx = nx * cosYaw - z1 * sinYaw;
          const lz = nx * sinYaw + z1 * cosYaw;
          const localRadius = Math.hypot(lx, ly);
          const angle = Math.atan2(ly, lx);
          const rad = localRadius / irisSinRadius;
          const mottle = sample2d(this.scleraMottle, 0.5 + 0.45 * lx, 0.5 + 0.45 * ly);
          const veins = sample2d(this.scleraVeins, 0.5 + 0.45 * lx, 0.5 + 0.45 * ly);
          const cornerFade = clamp(1 - Math.pow(Math.abs(u - 0.5) * 2.04, 2.4), 0, 1);
          const globeShade = clamp((nz - 0.08) / 0.76, 0, 1) * cornerFade;
          const distOut = clamp((rad - 1) / 0.42, 0, 1);
          const limbusRimBoost = Math.exp(-Math.pow((rad - 1.04) / 0.11, 2));
          const redBlotch = clamp(
            distOut * 0.82 + (1 - mottle) * 0.52 + veins * (0.55 + 0.22 * threat) - 0.24,
            0,
            1,
          );
          const darkPits = clamp((0.42 - mottle) * 2.4, 0, 1) * clamp(distOut * 1.6, 0, 1);
          const scleraLum = clamp(
            globeShade * (0.52 + 0.48 * mottle + 0.26 * limbusRimBoost) * (1 - 0.58 * darkPits),
            0,
            1,
          );
          let eyeR = scleraLum * (242 * (1 - redBlotch) + 195 * redBlotch);
          let eyeGb = scleraLum * (238 * (1 - redBlotch) + 18 * redBlotch);
          let eyeGl = clamp(scleraLum * (0.90 - 0.22 * redBlotch), 0, 0.95);
          let eyeBg = redBlotch * scleraLum * 22;
          const warpZone = clamp(1 - Math.abs(rad - 0.48) / 0.48, 0, 1);
          const radWarped = rad < 0.96
            ? rad * (1 + warpZone * (pupilWarpScale - 1) * 0.52)
            : rad;
          sampleIris(
            this.irisTexture,
            0.50 + Math.cos(angle) * (radWarped * 0.49),
            0.50 + Math.sin(angle) * (radWarped * 0.49),
            this.irisSample,
          );
          const bowlLight = clamp(0.84 + 0.22 * (ly / irisSinRadius) - 0.08 * (lx / irisSinRadius), 0.52, 1.12);
          const irisR = clamp(this.irisSample[0] * bowlLight, 0, 255);
          const irisGb = clamp(this.irisSample[1] * bowlLight, 0, 252);
          const irisGl = clamp(this.irisSample[2] * (0.88 + 0.14 * bowlLight), 0, 0.96);
          const irisBg = irisR - irisGb > 45 ? 18 + 8 * threat : 0;
          const inIris = lz > 0 && rad <= 1.01;
          const irisBlend = inIris ? clamp((1.01 - rad) / 0.025, 0, 1) : 0;
          eyeR += irisBlend * (irisR - eyeR);
          eyeGb += irisBlend * (irisGb - eyeGb);
          eyeGl += irisBlend * (irisGl - eyeGl);
          eyeBg += irisBlend * (irisBg - eyeBg);
          const inPupil = inIris && rad <= pupilRadius + 0.03;
          const pupilMask = inPupil ? clamp((pupilRadius - rad) / 0.022, 0, 1) : 0;
          eyeR *= 1 - pupilMask;
          eyeGb *= 1 - pupilMask;
          eyeGl *= 1 - pupilMask;
          eyeBg *= 1 - pupilMask;
          const glint1X = lx / irisSinRadius + 0.60 * pupilRadius - 0.03 * Math.sin(yaw);
          const glint1Y = ly / irisSinRadius - 0.02 * pupilRadius - 0.03 * Math.sin(pitch);
          const glint1 = Math.exp(-Math.pow(Math.hypot(glint1X, glint1Y) / 0.084, 2)) * pupilMask;
          const glint2X = lx / irisSinRadius - 0.24 * pupilRadius - 0.02 * Math.sin(yaw);
          const glint2Y = ly / irisSinRadius - 0.64 * pupilRadius - 0.02 * Math.sin(pitch);
          const glint2 = 0.74 * Math.exp(-Math.pow(Math.hypot(glint2X, glint2Y) / 0.056, 2)) * pupilMask;
          const glintTotal = Math.max(glint1, glint2) * (0.82 + 0.18 * hash);
          const glintVisible = glintTotal > 0.11 ? glintTotal : 0;
          eyeR = Math.max(eyeR, glintVisible * 245);
          eyeGb = Math.max(eyeGb, glintVisible * 245);
          eyeGl = Math.max(eyeGl, glintVisible * 0.90);
          const dUp = Math.max(0, y - yUpper);
          const dLow = Math.max(0, yLower - y);
          const aoUp = Math.pow(clamp(dUp / 0.24, 0, 1), 0.92);
          const aoLow = Math.pow(clamp(dLow / 0.08, 0.15, 1), 0.78);
          const lidShadow = aoUp * aoLow;
          eyeR *= lidShadow;
          eyeGb *= Math.pow(lidShadow, 1.28);
          eyeGl *= lidShadow;
          eyeBg *= lidShadow;
          fgR = eyeR;
          fgGb = eyeGb;
          fgB = eyeGb;
          bgRed = eyeBg;
          glyphValue = eyeGl;
        }

        const dRimUp = Math.abs(y - yUpper);
        const dRimLow = Math.abs(y - yLower);
        const softRim = inXSpan
          ? clamp(dRimUp / 0.032, 0.18, 1) * clamp(dRimLow / 0.024, 0.24, 1)
          : 1;
        fgR *= softRim;
        fgGb *= softRim;
        fgB *= softRim;
        bgRed *= softRim;
        glyphValue *= softRim;
        const dither = (hash - 0.5) * 0.038;
        const finalGlyph = glyphValue > 0.035 ? clamp(glyphValue + dither, 0, 1) : 0;
        this.charIndices[index] = clamp(
          roundHalfEven(finalGlyph * (this.numChars - 1)),
          0,
          this.numChars - 1,
        );
        const outputGb = clamp(fgGb, 0, 255);
        this.fg[index * 3] = Math.trunc(clamp(Math.max(fgR, outputGb), 0, 255));
        this.fg[index * 3 + 1] = Math.trunc(outputGb);
        this.fg[index * 3 + 2] = Math.trunc(outputGb);
        this.bg[index] = Math.trunc(clamp(bgRed, 0, 31));
      }
    }

    if (glitch > 0.05) this.applyOverdrive(t, glitch);
    return { charIndices: this.charIndices, fg: this.fg, bg: this.bg };
  }

  private applyOverdrive(t: number, glitch: number): void {
    const g = clamp(glitch, 0, 0.90);
    const tick = Math.trunc(t * 30);
    const originalChars = this.charIndices.slice();
    const originalFg = this.fg.slice();
    const originalBg = this.bg.slice();
    const chroma = Math.max(1, roundHalfEven(2 * g));
    for (let row = 0; row < GRID_H; row += 1) {
      const rowHash = hash2d(row, tick, 9001);
      const active = rowHash > 0.94 - 0.10 * g;
      const shift = active ? Math.trunc((rowHash - 0.5) * 12 * g) : 0;
      const split = rowHash > 0.86 - 0.14 * g;
      for (let col = 0; col < GRID_W; col += 1) {
        const destination = row * GRID_W + col;
        const source = row * GRID_W + mod(col - shift, GRID_W);
        this.charIndices[destination] = originalChars[source];
        this.fg[destination * 3] = originalFg[source * 3];
        this.fg[destination * 3 + 1] = originalFg[source * 3 + 1];
        this.fg[destination * 3 + 2] = originalFg[source * 3 + 2];
        this.bg[destination] = originalBg[source];
        if (split) {
          const redSource = row * GRID_W + mod(col - chroma - shift, GRID_W);
          this.fg[destination * 3] = Math.max(this.fg[destination * 3], originalFg[redSource * 3]);
        }
      }
    }
  }
}
