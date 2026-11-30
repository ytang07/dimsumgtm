import sharp from "sharp";

type RGB = [number, number, number];

function hsl([r, g, b]: RGB): { h: number; s: number; l: number } {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}
const hex = (c: RGB) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Async because sharp's raw pixel decode is.
export async function sampleLogoColors(png: Buffer): Promise<{ primary?: string; accent?: string; surface?: string }> {
  const { data, info } = await sharp(png).resize(128, 128, { fit: "inside", withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < info.width * info.height; i++) {
    const o = i * 4;
    if (data[o + 3] < 128) continue;
    const key = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4);
    const b = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += data[o]; b.g += data[o + 1]; b.b += data[o + 2];
    buckets.set(key, b);
  }
  const picked: RGB[] = [];
  for (const b of [...buckets.values()].sort((x, y) => y.n - x.n)) {
    const c: RGB = [Math.round(b.r / b.n), Math.round(b.g / b.n), Math.round(b.b / b.n)];
    if (picked.every((p) => dist(p, c) > 60)) picked.push(c);
    if (picked.length === 6) break;
  }
  const find = (ok: (c: { h: number; s: number; l: number }) => boolean) => {
    const c = picked.find((p) => ok(hsl(p)));
    return c ? hex(c) : undefined;
  };
  return {
    surface: find((c) => c.l > 0.9),
    primary: find((c) => c.h >= 190 && c.h <= 260 && c.s > 0.35),
    accent: find((c) => c.h >= 35 && c.h <= 65 && c.s > 0.35),
  };
}
