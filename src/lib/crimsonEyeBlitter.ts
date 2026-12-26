import {
  CANVAS_SCALE,
  CELL_H,
  CELL_W,
  GRID_H,
  GRID_W,
  XEROX_GLYPH_POOL,
  type CrimsonFrame,
} from './crimsonEyeRenderer';

const R_LEVELS = 24;
const GB_LEVELS = 24;
const BG_LEVELS = 4;
const BG_VALUES = [0, 8, 17, 27];
const COMBO_COUNT = R_LEVELS * GB_LEVELS * BG_LEVELS;
const RENDER_CELL_W = CELL_W * CANVAS_SCALE;
const RENDER_CELL_H = CELL_H * CANVAS_SCALE;
const CELL_PIXELS = RENDER_CELL_W * RENDER_CELL_H;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Canvas implementation of the source's multi-tone Xerox glyph LUT blitter. */
export class CrimsonEyeBlitter {
  readonly pixelWidth = GRID_W * RENDER_CELL_W;
  readonly pixelHeight = GRID_H * RENDER_CELL_H;
  readonly numChars: number;
  private readonly tiles: Uint32Array;
  private readonly redQuantization = new Uint8Array(256);
  private readonly greyQuantization = new Uint8Array(256);
  private readonly backgroundQuantization = new Uint8Array(32);

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = RENDER_CELL_W;
    canvas.height = RENDER_CELL_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D is required for the Crimson eye renderer');

    const records: { mask: Uint8Array; density: number }[] = [];
    for (const char of new Set(XEROX_GLYPH_POOL)) {
      ctx.clearRect(0, 0, RENDER_CELL_W, RENDER_CELL_H);
      if (char !== ' ') {
        ctx.font = `bold ${9 * CANVAS_SCALE}px Consolas, "Lucida Console", "Courier New", monospace`;
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(char, RENDER_CELL_W / 2, RENDER_CELL_H / 2 + 0.5 * CANVAS_SCALE);
      }
      const data = ctx.getImageData(0, 0, RENDER_CELL_W, RENDER_CELL_H).data;
      const mask = new Uint8Array(CELL_PIXELS);
      let density = 0;
      for (let pixel = 0; pixel < CELL_PIXELS; pixel += 1) {
        const alpha = data[pixel * 4 + 3] / 255;
        mask[pixel] = data[pixel * 4 + 3];
        density += Math.min(1, alpha * 1.28);
      }
      records.push({ mask, density: char === ' ' ? -1 : density / CELL_PIXELS });
    }
    records.sort((a, b) => a.density - b.density);
    const masks = records.map((record) => record.mask);
    this.numChars = masks.length;

    const littleEndian = new Uint8Array(new Uint32Array([0x11223344]).buffer)[0] === 0x44;
    const pack = (red: number, green: number, blue: number): number => {
      const r = Math.trunc(clamp(red, 0, 255));
      const g = Math.trunc(clamp(green, 0, 255));
      const b = Math.trunc(clamp(blue, 0, 255));
      return littleEndian
        ? (0xff000000 | (b << 16) | (g << 8) | r) >>> 0
        : ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0;
    };

    this.tiles = new Uint32Array(this.numChars * COMBO_COUNT * CELL_PIXELS);
    for (let charIndex = 0; charIndex < this.numChars; charIndex += 1) {
      const mask = masks[charIndex];
      for (let redIndex = 0; redIndex < R_LEVELS; redIndex += 1) {
        const red = (redIndex / (R_LEVELS - 1)) * 255;
        for (let greyIndex = 0; greyIndex < GB_LEVELS; greyIndex += 1) {
          const grey = (greyIndex / (GB_LEVELS - 1)) * 255;
          const foregroundRed = Math.max(red, grey);
          for (let backgroundIndex = 0; backgroundIndex < BG_LEVELS; backgroundIndex += 1) {
            const combo = redIndex * (GB_LEVELS * BG_LEVELS) + greyIndex * BG_LEVELS + backgroundIndex;
            const tileOffset = (charIndex * COMBO_COUNT + combo) * CELL_PIXELS;
            const backgroundRed = BG_VALUES[backgroundIndex];
            for (let pixel = 0; pixel < CELL_PIXELS; pixel += 1) {
              const alpha = Math.min(1, (mask[pixel] / 255) * 1.28);
              const inverse = 1 - alpha;
              this.tiles[tileOffset + pixel] = pack(
                backgroundRed * inverse + foregroundRed * alpha,
                backgroundRed * 0.05 * inverse + grey * alpha,
                backgroundRed * 0.09 * inverse + grey * alpha,
              );
            }
          }
        }
      }
    }

    for (let value = 0; value < 256; value += 1) {
      this.redQuantization[value] = (value * (R_LEVELS - 1) + 127) >> 8;
      this.greyQuantization[value] = (value * (GB_LEVELS - 1) + 127) >> 8;
    }
    for (let value = 0; value < 32; value += 1) {
      this.backgroundQuantization[value] = clamp((value * BG_LEVELS) >> 5, 0, BG_LEVELS - 1);
    }
  }

  render(frame: CrimsonFrame, pixels: Uint32Array): void {
    const tiles = this.tiles;
    const pixelWidth = this.pixelWidth;
    let index = 0;
    for (let row = 0; row < GRID_H; row += 1) {
      let destination = row * RENDER_CELL_H * pixelWidth;
      for (let col = 0; col < GRID_W; col += 1) {
        const red = frame.fg[index * 3];
        const grey = frame.fg[index * 3 + 1];
        const background = frame.bg[index];
        const combo = this.redQuantization[red] * (GB_LEVELS * BG_LEVELS)
          + this.greyQuantization[grey] * BG_LEVELS
          + this.backgroundQuantization[background];
        const tileOffset = (frame.charIndices[index] * COMBO_COUNT + combo) * CELL_PIXELS;
        for (let cellRow = 0; cellRow < RENDER_CELL_H; cellRow += 1) {
          const source = tileOffset + cellRow * RENDER_CELL_W;
          const target = destination + cellRow * pixelWidth;
          for (let cellCol = 0; cellCol < RENDER_CELL_W; cellCol += 1) {
            pixels[target + cellCol] = tiles[source + cellCol];
          }
        }
        index += 1;
        destination += RENDER_CELL_W;
      }
    }
  }
}
