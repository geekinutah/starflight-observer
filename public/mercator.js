/**
 * Exact Starflight I (1986) & Starflight II (1989) planetary Mercator map generator.
 *
 * Direct, bit-exact JavaScript port of Binary Systems' `FRACT-OV` (`MERCATOR-GEN`)
 * and `ORBIT-OV` (`INIT-ORBIT`) routines as disassembled in `s-macke/starflight-reverse`.
 *
 * Both Starflight I and Starflight II use the exact same fractal algorithm and
 * constants to synthesize a 48x24 signed 8-bit elevation grid (heights in -127..+127)
 * from each planet's 16-bit `GLOBALSEED`:
 *
 *   - Procedural planets (species < 18): low 16 bits of the planet's instance offset (`CI DROP`)
 *   - Hand-configured planets (species >= 18): `tseed` from the `PLANET` template record
 *
 * Starflight I applies two special overrides inside `ORBIT-OV` (`INIT-ORBIT`):
 *   - Earth (species 18, Sol 215,86 orbit 3): loads a hardcoded 48x24 bitmap (game file 0x8a)
 *   - Crystal Planet (species 23, 192,152 orbit 5): fills the 48x24 grid with constant 0x61 (97)
 *
 * Coordinate convention:
 *   - `x` runs 0..47 west-to-east (longitude)
 *   - `y` runs 0..23 south-to-north (latitude: y = 0 is south pole, y = 23 is north pole)
 */

export const MERCATOR_WIDTH = 48;          // 0x0030 columns
export const MERCATOR_HEIGHT = 24;         // 0x0018 rows
export const MERCATOR_SCALE = 0x0075;      // 117 — initial displacement amplitude (STD)
export const MERCATOR_RATIO_NUM = 0x5192;  // 20882 — amplitude decay numerator (RATIO+2)
export const MERCATOR_RATIO_DEN = 0x7fff;  // 32767 — amplitude decay denominator (RATIO)
export const FNULL = -128;                 // 0x80 (0xFF80 sign-extended) — unset cell sentinel

export const SF1_SPECIES_EARTH = 18;       // 0x12 — Sol orbit 3 (hardcoded file 0x8a)
export const SF1_SPECIES_CRYSTAL = 23;     // 0x17 — Crystal Planet (flat 0x61)
export const CRYSTAL_PLANET_HEIGHT = 0x61; // 97

/**
 * Starflight's 16-bit linear congruential PRNG (`[RRND]` at FRACT-OV 0xe3c0).
 *
 * Updates `SEED = (SEED * 0x7ABD + 0x1B0F) & 0xFFFF` and returns a signed 16-bit
 * integer uniformly distributed in `[low, high)`.
 */
export function createRng(initialSeed) {
  let seed = initialSeed & 0xffff;

  return {
    /** Return an integer in `[low, high)` matching x86 `[RRND]`. */
    rrnd(low, high) {
      seed = (Math.imul(seed, 0x7abd) + 0x1b0f) & 0xffff;
      const span = (high - low) & 0xffff;
      const offset = (seed * span) >>> 16;
      // Wrap to signed 16-bit integer (matches 16-bit `add dx, cx`)
      return ((offset + low) << 16) >> 16;
    },
    get seed() {
      return seed;
    },
  };
}

/**
 * Spherical coordinate wrapping (`[SWRAP]` at FRACT-OV 0xe469).
 *
 * Crossing a pole reflects latitude and shifts longitude by 180 degrees (`width / 2`);
 * longitude wraps around `[0, width)`.
 */
export function sphereWrap(x, y, width = MERCATOR_WIDTH, height = MERCATOR_HEIGHT) {
  if (y < 0) {
    y = -(y + 1);
    x += width >> 1;
  } else if (y >= height) {
    y = height - y + height + 1;
    x += width >> 1;
  }

  if (x < 0) {
    x += width;
  } else if (x >= width) {
    x -= width;
  }

  return [x, y];
}

/**
 * Clamp a signed elevation to `[-127, +127]` (`C+LIMIT` at FRACT-OV 0xe3e0).
 * Note that -128 (`FNULL`) is reserved to mark cells not yet populated.
 */
export function clampHeight(value) {
  if (value > 0x7f) return 0x7f;
  if (value < -0x7f) return -0x7f;
  return value;
}

/**
 * Run Starflight's exact `MERCATOR-GEN` fractal midpoint-displacement algorithm
 * for a 16-bit planet seed.
 *
 * Returns a 48x24 `Int8Array` (length 1152) indexed as `y * 48 + x` where
 * `y = 0` is the south pole and `y = 23` is the north pole.
 */
export function generateMercatorHeights(seed) {
  const grid = new Int8Array(MERCATOR_WIDTH * MERCATOR_HEIGHT);
  grid.fill(FNULL);

  const rng = createRng(seed);

  function cellIndex(x, y) {
    const [wx, wy] = sphereWrap(x, y, MERCATOR_WIDTH, MERCATOR_HEIGHT);
    return wy * MERCATOR_WIDTH + wx;
  }

  function getHeight(x, y) {
    return grid[cellIndex(x, y)];
  }

  /** Write height only if the cell is still `FNULL` (`[!HEIGHT]` at 0xe50f). */
  function setHeightIfUnset(x, y, value) {
    const idx = cellIndex(x, y);
    if (grid[idx] === FNULL) {
      grid[idx] = value;
    }
  }

  /**
   * GENANCHORS (0xe3a6) + SETANCHORS (0xe541):
   * Generates 4 initial corner heights on the Forth stack and pops them in LIFO
   * order into (48, 0), (48, 23), (0, 23), and (0, 0).
   *
   * Subtlety: because SPHEREWRAP is ON, x = 48 wraps to x = 0. Thus `a3` anchors
   * (0, 0) and `a2` anchors (0, 23); `a1` and `a0` still advance the PRNG, then
   * become no-ops in `!HEIGHT` because those cells are already populated.
   */
  const a0 = rng.rrnd(-MERCATOR_SCALE, MERCATOR_SCALE);
  const a1 = rng.rrnd(-MERCATOR_SCALE, MERCATOR_SCALE);
  const a2 = rng.rrnd(-MERCATOR_SCALE, MERCATOR_SCALE);
  const a3 = rng.rrnd(-MERCATOR_SCALE, MERCATOR_SCALE);

  setHeightIfUnset(MERCATOR_WIDTH, 0, a3);
  setHeightIfUnset(MERCATOR_WIDTH, MERCATOR_HEIGHT - 1, a2);
  setHeightIfUnset(0, MERCATOR_HEIGHT - 1, a1);
  setHeightIfUnset(0, 0, a0);

  /**
   * Recursive midpoint displacement (`[FRACTAL]` at 0xe6c2).
   *
   * Note: `XYANCHOR` is OFF during `MERCATOR-GEN`, so `DISPLACEMENT` simply
   * draws `rng.rrnd(-std, std)` sequentially. Even when a target cell is already
   * populated (e.g. via seam wrapping), the PRNG draw still happens before
   * `setHeightIfUnset` checks `FNULL`, preserving exact RNG lockstep.
   */
  function subdivide(std, x1, y1, x2, y2) {
    const dxGt1 = x2 - x1 - 1 > 0;
    const dyGt1 = y2 - y1 - 1 > 0;
    if (!dxGt1 && !dyGt1) return;

    // MIDPT (0xe691): arithmetic right shift
    const xMid = (x1 + x2) >> 1;
    const yMid = (y1 + y2) >> 1;

    // YSHIFT (0xe5b4): interpolate vertically along column `tx`
    function yShift(tx) {
      const avg = (getHeight(tx, y1) + getHeight(tx, y2)) >> 1;
      const disp = rng.rrnd(-std, std);
      setHeightIfUnset(tx, yMid, clampHeight(avg + disp));
    }

    // XSHIFT (0xe56d): interpolate horizontally along row `ty`
    function xShift(ty) {
      const avg = (getHeight(x1, ty) + getHeight(x2, ty)) >> 1;
      const disp = rng.rrnd(-std, std);
      setHeightIfUnset(xMid, ty, clampHeight(avg + disp));
    }

    // EDGES (0xe5fb): vertical edges first, then horizontal edges
    if (dyGt1) {
      if (x1 === 0) yShift(x1);
      yShift(x2);
    }
    if (dxGt1) {
      if (y1 === 0) xShift(y1);
      xShift(y2);
    }

    // CENTER (0xe630): average the four edge midpoints and displace
    if (dxGt1 && dyGt1) {
      const sum =
        getHeight(xMid, y1) +
        getHeight(xMid, y2) +
        getHeight(x1, yMid) +
        getHeight(x2, yMid);
      const avg = sum >> 2;
      const disp = rng.rrnd(-std, std);
      setHeightIfUnset(xMid, yMid, clampHeight(avg + disp));
    }

    // NEWSTD (0xe6aa): scale displacement amplitude by 0x5192 / 0x7FFF (min 1)
    let nextStd = Math.trunc((std * MERCATOR_RATIO_NUM) / MERCATOR_RATIO_DEN);
    if (nextStd <= 0) nextStd = 1;

    // Recurse into the 4 sub-quadrants in Starflight's exact order
    subdivide(nextStd, x1, y1, xMid, yMid);
    subdivide(nextStd, xMid, y1, x2, yMid);
    subdivide(nextStd, x1, yMid, xMid, y2);
    subdivide(nextStd, xMid, yMid, x2, y2);
  }

  // FRACT-REGION (0xe78c): region (XLL=0, YLL=0, XUR=48, YUR=23)
  subdivide(MERCATOR_SCALE, 0, 0, MERCATOR_WIDTH, MERCATOR_HEIGHT - 1);

  return grid;
}

/**
 * Return the exact 48x24 Mercator heightmap for any Starflight I or II planet,
 * including Starflight I's hardcoded overrides in `ORBIT-OV` (`INIT-ORBIT`).
 */
export function getPlanetMercatorHeights(planet, { game = 1, earthmap = null } = {}) {
  if (game === 1) {
    // ORBIT-OV WF0BB: Crystal Planet (species 23) fills MERCATOR with 0x61
    if (planet.species === SF1_SPECIES_CRYSTAL) {
      const flat = new Int8Array(MERCATOR_WIDTH * MERCATOR_HEIGHT);
      flat.fill(CRYSTAL_PLANET_HEIGHT);
      return flat;
    }
    // ORBIT-OV WF0C7: Earth (species 18) loads hardcoded file 0x8a
    if (planet.species === SF1_SPECIES_EARTH && earthmap && earthmap.length >= MERCATOR_WIDTH * MERCATOR_HEIGHT) {
      return Int8Array.from(earthmap.slice(0, MERCATOR_WIDTH * MERCATOR_HEIGHT));
    }
  }
  return generateMercatorHeights(planet.seed);
}

/**
 * Map a signed 8-bit Mercator height to a hardware EGA color index (0..15)
 * using Starflight's `COLORMAP` routine (SF1 0x97cc / SF2 0x90af).
 *
 * Negative elevations map to band 0 (ocean/lowest); non-negative elevations
 * select one of 8 bands via `(height >> 1) & 0x38` into the 64-byte `cmapRow`.
 */
export function heightToColorIndex(height, cmapRow) {
  const offset = height < 0 ? 0 : (height >> 1) & 0x38;
  return cmapRow[offset] & 0x0f;
}
