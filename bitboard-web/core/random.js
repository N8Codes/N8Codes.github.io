// Dice and the terrain generator's randomness. Dice come straight from the browser's cryptographic source, with
// rejection sampling so every face is equally likely. The generator draws one seed from it and runs a fast PRNG for its
// thousands of draws; the host sends the generated ground, never the seed, so every device shows the same.

export const STANDARD_SIDES = Object.freeze([4, 6, 8, 10, 12, 20, 100]);
export const MAX_DICE = 20;

/** A whole number in 0..n-1 from the cryptographic source, unbiased. */
export function secureBelow(n) {
  if (!(Number.isInteger(n) && n >= 1 && n <= 2 ** 32)) throw new RangeError("n");
  const limit = 2 ** 32 - (2 ** 32 % n);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** [count] dice of [sides] faces, each 1..sides. [below] is the source, for tests. */
export function roll(count, sides, below = secureBelow) {
  if (!(Number.isInteger(count) && count >= 1 && count <= MAX_DICE)) throw new RangeError(`count must be 1..${MAX_DICE}`);
  if (!(Number.isInteger(sides) && sides >= 2 && sides <= 1000)) throw new RangeError("sides must be 2..1000");
  const values = Array.from({ length: count }, () => below(sides) + 1);
  return { count, sides, values, total: values.reduce((a, b) => a + b, 0) };
}

/** A fast seeded generator (sfc32) with nextDouble in [0, 1). [seed] is four 32-bit words. */
export function seeded(seed = crypto.getRandomValues(new Uint32Array(4))) {
  let [a, b, c, d] = seed;
  const next = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b | 0) + d | 0;
    d = d + 1 | 0;
    a = b ^ (b >>> 9);
    b = c + (c << 3) | 0;
    c = (c << 21) | (c >>> 11);
    c = c + t | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return { nextDouble: next };
}
