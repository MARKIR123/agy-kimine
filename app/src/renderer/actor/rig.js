// Matrices are row-major. Bind-space axes are X forward, Y left, Z up.
export function mul(a, b) {
  const out = new Array(9);
  for (let i = 0; i < 9; i += 3) {
    for (let j = 0; j < 3; j++) {
      out[i+j] = a[i]*b[j] + a[i+1]*b[j+3] + a[i+2]*b[j+6];
    }
  }
  return out;
}

function transform(r, p, offset) {
  return [0, 3, 6].map((i, k) =>
    r[i]*p[0] + r[i+1]*p[1] + r[i+2]*p[2] + offset[k]);
}

// Scale on the right of R, so the axes rotate with the joint. Each layer
// interpolates from identity. Parent scaling is inherited by child offsets too.
export function composeBone(parent, head, rotation, move, factors) {
  const local = factors ? rotation.map((x, i) => x * factors[i % 3]) : rotation;
  const r = parent ? mul(parent.r, local) : local;
  const pivot = head.map((x, i) => x + move[i]);
  const world = parent ? transform(parent.r, pivot, parent.t) : pivot;
  return { r, t: transform(r, head.map(x => -x), world) };
}

export function scaleLayers(scales) {
  const byBone = new Map();
  for (const [name, factors, weight = 1] of scales ?? []) {
    const k = Math.min(1, Math.max(0, weight));
    const product = byBone.get(name) ?? [1, 1, 1];
    for (let j = 0; j < 3; j++) {
      if (Number.isFinite(factors[j]) && factors[j] > 0 && Number.isFinite(k)) {
        product[j] *= 1 + (factors[j] - 1) * k;
      }
    }
    byBone.set(name, product);
  }
  return byBone;
}

// The shoulder follows torso squash, but its axes must still be a rotation.
// Change the basis about the joint itself so the attachment point stays put.
export function reorient(joint, head, r) {
  const pivot = transform(joint.r, head, joint.t);
  return { r, t: transform(r, head.map(x => -x), pivot) };
}

// The grip track describes the projected elbow-to-wrist reach. Rotate the
// forearm towards the viewer to achieve it without shortening the bone.
export function foreshorten(joint, head, palm, reach) {
  if (reach[1] >= 1) return joint;
  const delta = palm.map((v,i) => v-head[i]);
  const length = Math.hypot(...delta);
  const unit = delta.map(v => v/length);
  const [x,y,z] = transform(joint.r, unit, [0,0,0]);
  const [,b,c] = transform(joint.r, unit.map((v,i) => v*reach[i]), [0,0,0]);
  const a = Math.sqrt(Math.max(0,1-b*b-c*c));
  // Shortest arc from the original palm direction to the grip, without
  // introducing a twist about the forearm.
  const i=y*c-z*b, j=z*a-x*c, k=x*b-y*a, t=1/(1+x*a+y*b+z*c);
  return reorient(joint,head,mul([
    1-t*(j*j+k*k), t*i*j-k, t*i*k+j,
    t*i*j+k, 1-t*(i*i+k*k), t*j*k-i,
    t*i*k-j, t*j*k+i, 1-t*(i*i+j*j),
  ],joint.r));
}

// Only puff the skin transverse to this segment. The centerline and the
// child's joint transform stay intact, so seven sections never become 1.4^7.
export function thickenSegment(matrix, head, end, width) {
  const delta = end.map((x, i) => x - head[i]);
  const length = Math.hypot(...delta);
  if (!length) return matrix;
  const n = delta.map(x => x / length);
  const radial = n.flatMap((a, i) => n.map((b, j) =>
    (i === j ? width : 0) + (1 - width) * a * b));
  return composeBone(matrix, head, radial, [0, 0, 0]);
}

// CPU equivalent of the vertex shader, for visibility of surface stamps.
// Taking cofactors after blending also handles shear inherited from parents.
export function transformNormal(r, normal) {
  const cross = (i, j) => [
    r[i+1]*r[j+2] - r[i+2]*r[j+1],
    r[i+2]*r[j] - r[i]*r[j+2],
    r[i]*r[j+1] - r[i+1]*r[j],
  ];
  const x = cross(3, 6);
  const det = r[0]*x[0] + r[1]*x[1] + r[2]*x[2];
  const cofactor = [...x, ...cross(6, 0), ...cross(0, 3)];
  const n = transform(Math.abs(det) > 1e-6 ? cofactor : r, normal, [0, 0, 0]);
  const length = Math.max(Math.hypot(...n), 1e-6);
  const sign = det < -1e-6 ? -1 : 1;
  return n.map(v => v * sign / length);
}
