import type { AtlasAnim, AtlasJson, PetZone, PetZoneRect } from './atlas.js';

const NUMERIC_TAG_RE = /^\d+$/;

/**
 * Resolve an animation key with an optional tag (`base@tag`).
 * - When `tag` is provided, returns `base@tag` if present in `atlas.anims`, else `base`.
 * - When `tag` is omitted and `base` itself is tagged (`foo@bar`), returns `base` if present,
 *   otherwise falls back to the untagged base (`foo`).
 */
export function resolveAnim(atlas: AtlasJson, base: string, tag?: string): string {
  if (tag !== undefined && tag.length > 0) {
    const tagged = `${base}@${tag}`;
    if (tagged in atlas.anims) {
      return tagged;
    }
    return base;
  }

  if (base in atlas.anims) {
    return base;
  }

  const atIdx = base.indexOf('@');
  if (atIdx > 0) {
    const untagged = base.slice(0, atIdx);
    if (untagged in atlas.anims) {
      return untagged;
    }
    return untagged;
  }

  return base;
}

/**
 * List `base` and all numeric-tagged random variants (`base@1`, `base@2`, ...)
 * present in `atlas.anims`. Non-numeric tags (such as zone tags like `@head` or
 * `@smug`) are excluded.
 */
export function listVariants(atlas: AtlasJson, base: string): string[] {
  const result: string[] = [];
  if (base in atlas.anims) {
    result.push(base);
  }

  const prefix = `${base}@`;
  const numericVariants: { name: string; num: number }[] = [];
  for (const key of Object.keys(atlas.anims)) {
    if (!key.startsWith(prefix)) continue;
    const tag = key.slice(prefix.length);
    if (NUMERIC_TAG_RE.test(tag)) {
      numericVariants.push({ name: key, num: Number.parseInt(tag, 10) });
    }
  }

  numericVariants.sort((a, b) => a.num - b.num || a.name.localeCompare(b.name));
  for (const item of numericVariants) {
    result.push(item.name);
  }
  return result;
}

/**
 * Pick a random variant from `listVariants(atlas, base)`.
 * When there are >= 2 variants, avoids repeating `last`.
 * When there are no numeric variants, returns `base`.
 */
export function pickRandomVariant(
  atlas: AtlasJson,
  base: string,
  last?: string | null,
  rng: () => number = Math.random,
): string {
  const variants = listVariants(atlas, base);
  if (variants.length === 0) {
    return base;
  }
  if (variants.length === 1) {
    return variants[0];
  }

  const pool = last ? variants.filter((v) => v !== last) : variants;
  const candidates = pool.length > 0 ? pool : variants;
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.min(0.999999999999, Math.max(0, raw)) : 0;
  const idx = Math.floor(clamped * candidates.length);
  return candidates[idx];
}

/**
 * Hit-test `(x, y)` in nativeSize canvas coordinates against `zones` in priority order.
 * Returns the first matching zone, or `'body'` when none match.
 */
export function hitPetZone(
  zones: readonly PetZoneRect[] | undefined,
  x: number,
  y: number,
): PetZone {
  if (!zones || zones.length === 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
    return 'body';
  }
  for (const rect of zones) {
    if (
      x >= rect.x &&
      x < rect.x + rect.w &&
      y >= rect.y &&
      y < rect.y + rect.h
    ) {
      return rect.zone;
    }
  }
  return 'body';
}

/**
 * Compute total duration in milliseconds for one full playthrough of an animation
 * (sum of per-frame durations), or `null` if the animation does not exist.
 */
export function getAnimDurationMs(atlas: AtlasJson, animName: string): number | null {
  const anim: AtlasAnim | undefined = atlas.anims[animName];
  if (!anim || anim.frames.length === 0) {
    return null;
  }
  if (typeof anim.ms === 'number') {
    return Math.max(1, anim.ms) * anim.frames.length;
  }
  let total = 0;
  const lastMs = anim.ms[anim.ms.length - 1] ?? 100;
  for (let i = 0; i < anim.frames.length; i++) {
    const dur = anim.ms[i] ?? lastMs;
    total += Math.max(1, dur);
  }
  return total;
}
