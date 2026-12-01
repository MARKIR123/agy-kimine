import {
  BIG_CAT_ANIMS,
  MINI_CAT_ANIMS,
  type AtlasJson,
} from './atlas.js';
import placeholderBigAtlasRaw from './placeholder/big.json';
import placeholderBigPngUrl from './placeholder/big.png?url';
import placeholderMiniAtlasRaw from './placeholder/mini.json';
import placeholderMiniPngUrl from './placeholder/mini.png?url';

export interface ResolvedAtlasAsset {
  atlas: AtlasJson;
  imageUrl: string;
  source: 'neon' | 'placeholder';
}

export interface SpritePackAssets {
  big: ResolvedAtlasAsset;
  mini: ResolvedAtlasAsset;
}

const neonJsonModules = import.meta.glob<AtlasJson>('./neon/*.json', {
  eager: true,
  import: 'default',
});

const neonPngModules = import.meta.glob<string>('./neon/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
});

function isValidAtlasForAnims(
  value: unknown,
  requiredAnims: readonly string[],
): value is AtlasJson {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<AtlasJson>;
  if (
    !obj.nativeSize ||
    typeof obj.nativeSize.w !== 'number' ||
    typeof obj.nativeSize.h !== 'number' ||
    obj.nativeSize.w <= 0 ||
    obj.nativeSize.h <= 0
  ) {
    return false;
  }
  if (typeof obj.baseline !== 'number' || !obj.frames || !obj.anims) {
    return false;
  }
  for (const name of requiredAnims) {
    const anim = obj.anims[name];
    if (!anim || !Array.isArray(anim.frames) || anim.frames.length === 0) {
      return false;
    }
    for (const fk of anim.frames) {
      if (!(fk in obj.frames)) {
        return false;
      }
    }
  }
  return true;
}

export function selectAtlasAsset(
  role: 'big' | 'mini',
  jsonMap: Record<string, AtlasJson>,
  pngMap: Record<string, string>,
  fallbackAtlas: AtlasJson,
  fallbackImageUrl: string,
): ResolvedAtlasAsset {
  const requiredAnims = role === 'big' ? BIG_CAT_ANIMS : MINI_CAT_ANIMS;
  const candidateJson = jsonMap[`./neon/${role}.json`];
  const candidatePng = pngMap[`./neon/${role}.png`];

  if (
    typeof candidatePng === 'string' &&
    candidatePng.length > 0 &&
    isValidAtlasForAnims(candidateJson, requiredAnims)
  ) {
    return {
      atlas: candidateJson,
      imageUrl: candidatePng,
      source: 'neon',
    };
  }

  return {
    atlas: fallbackAtlas,
    imageUrl: fallbackImageUrl,
    source: 'placeholder',
  };
}

export function resolveSpritePack(): SpritePackAssets {
  return {
    big: selectAtlasAsset(
      'big',
      neonJsonModules,
      neonPngModules,
      placeholderBigAtlasRaw as AtlasJson,
      placeholderBigPngUrl,
    ),
    mini: selectAtlasAsset(
      'mini',
      neonJsonModules,
      neonPngModules,
      placeholderMiniAtlasRaw as AtlasJson,
      placeholderMiniPngUrl,
    ),
  };
}
