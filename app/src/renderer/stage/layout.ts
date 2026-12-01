export interface MiniLayout {
  xs: number[];
  width: number;
}

export function layoutMinis(
  count: number,
  bigW: number,
  miniW: number,
  gap: number,
): MiniLayout {
  const n = count > 0 ? Math.floor(count) : 0;
  if (n === 0) {
    return { xs: [], width: bigW };
  }

  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    xs.push(bigW + gap + i * (miniW + gap));
  }
  return {
    xs,
    width: bigW + n * (gap + miniW),
  };
}
