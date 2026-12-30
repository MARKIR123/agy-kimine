import type { AtlasAnim, AtlasJson, PetZone, PetZoneRect } from './atlas.js';

const NUMERIC_TAG_RE = /^\d+$/;

export type PlaybackMode = 'puppet' | 'sprite';

export interface PlaybackSelection {
  mode: PlaybackMode;
  anim: string;
}

export interface ListedAtlasAnim {
  name: string;
  mode: PlaybackMode;
}

function hasPuppetAnim(atlas: AtlasJson, name: string): boolean {
  return Boolean(atlas.puppet?.anims && name in atlas.puppet.anims);
}

export function hasAnyAnim(atlas: AtlasJson, name: string): boolean {
  return hasPuppetAnim(atlas, name) || name in atlas.anims;
}

/**
 * Resolve an animation key with an optional tag (`base@tag`), checking both
 * `atlas.puppet.anims` and `atlas.anims`.
 * - When `tag` is provided, returns `base@tag` if present, else `base`.
 * - When `tag` is omitted and `base` itself is tagged (`foo@bar`), returns `base`
 *   if present, otherwise falls back to the untagged base (`foo`).
 */
export function resolveAnim(atlas: AtlasJson, base: string, tag?: string): string {
  if (tag !== undefined && tag.length > 0) {
    const tagged = `${base}@${tag}`;
    if (hasAnyAnim(atlas, tagged)) {
      return tagged;
    }
    return base;
  }

  if (hasAnyAnim(atlas, base)) {
    return base;
  }

  const atIdx = base.indexOf('@');
  if (atIdx > 0) {
    const untagged = base.slice(0, atIdx);
    if (hasAnyAnim(atlas, untagged)) {
      return untagged;
    }
    return untagged;
  }

  return base;
}

/**
 * List `base` and all numeric-tagged random variants (`base@1`, `base@2`, ...)
 * present across `atlas.anims` and `atlas.puppet?.anims`. Non-numeric tags
 * (such as zone tags like `@head` or `@smug`) are excluded.
 */
export function listVariants(atlas: AtlasJson, base: string): string[] {
  const allKeys = new Set<string>(Object.keys(atlas.anims));
  if (atlas.puppet?.anims) {
    for (const k of Object.keys(atlas.puppet.anims)) {
      allKeys.add(k);
    }
  }

  const result: string[] = [];
  if (allKeys.has(base)) {
    result.push(base);
  }

  const prefix = `${base}@`;
  const numericVariants: { name: string; num: number }[] = [];
  for (const key of allKeys) {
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
 * Sticky variant of `hitPetZone`: stays on `current` until `(x, y)` leaves
 * `current`'s rect(s) by at least `margin` native pixels (rect expanded by
 * `margin - 1`). Never sticks when `current` is `null` or `'body'`.
 */
export function hitPetZoneSticky(
  zones: readonly PetZoneRect[] | undefined,
  x: number,
  y: number,
  current: PetZone | null,
  margin = 2,
): PetZone {
  if (!zones || zones.length === 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
    return 'body';
  }
  if (current !== null && current !== 'body' && Number.isFinite(margin) && margin > 0) {
    const pad = Math.max(0, margin - 1);
    for (const rect of zones) {
      if (rect.zone !== current) continue;
      if (
        x >= rect.x - pad &&
        x < rect.x + rect.w + pad &&
        y >= rect.y - pad &&
        y < rect.y + rect.h + pad
      ) {
        return current;
      }
    }
  }
  return hitPetZone(zones, x, y);
}

/**
 * Compute total duration in milliseconds for one full playthrough of an animation.
 * For puppet animations (in `atlas.puppet.anims`), returns `durationMs`.
 * For frame-by-frame animations, sums per-frame durations.
 * Returns `null` if the animation does not exist.
 */
export function getAnimDurationMs(atlas: AtlasJson, animName: string): number | null {
  const puppetAnim = atlas.puppet?.anims?.[animName];
  if (puppetAnim && Number.isFinite(puppetAnim.durationMs) && puppetAnim.durationMs > 0) {
    return Math.max(1, puppetAnim.durationMs);
  }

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

/**
 * Decide whether Big Cat should play `animName` via `PuppetPlayer` or frame-by-frame
 * `SpritePlayer`. Resolves tagged variants with fallback to untagged base.
 * When `atlas.puppet` is absent, always selects `'sprite'`.
 */
export function selectBigPlayback(
  atlas: AtlasJson,
  animName: string,
): PlaybackSelection {
  // Keep the fallback player primed while the actor performs a 3D-only idle.
  if (animName==='idle_act_stretch' && !hasAnyAnim(atlas,animName)) animName='idle';
  const resolved = resolveAnim(atlas, animName);
  if (hasPuppetAnim(atlas, resolved)) {
    return { mode: 'puppet', anim: resolved };
  }
  return { mode: 'sprite', anim: resolved };
}

/**
 * List every playable animation in `atlas` (both puppet and frame-by-frame),
 * tagging each with the mode that will play it.
 */
export function listAllAtlasAnims(atlas: AtlasJson): ListedAtlasAnim[] {
  const seen = new Set<string>();
  const out: ListedAtlasAnim[] = [];

  if (atlas.puppet?.anims) {
    for (const name of Object.keys(atlas.puppet.anims)) {
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({ name, mode: 'puppet' });
    }
  }
  for (const name of Object.keys(atlas.anims)) {
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, mode: 'sprite' });
  }
  return out;
}
