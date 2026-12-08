import * as THREE from 'three';

const COLOR_START = new THREE.Color('#65d61e'); // Bright lime-green (Fig 3/4 start)
const COLOR_MID = new THREE.Color('#34bc36');   // Fresh vibrant green
const COLOR_END = new THREE.Color('#0f9438');   // Deep emerald green (Fig 4 end)

function samplePipeColor(t, outColor) {
  if (t < 0.5) {
    outColor.copy(COLOR_START).lerp(COLOR_MID, t * 2);
  } else {
    outColor.copy(COLOR_MID).lerp(COLOR_END, (t - 0.5) * 2);
  }
  return outColor;
}

/**
 * Converts a grid path [[r, c], ...] into a smooth 2D polyline with rounded corners.
 */
function buildRoundedCenterline(points2D, cornerRadius = 0.36, arcSteps = 8) {
  if (points2D.length <= 1) return points2D.slice();

  const out = [];
  out.push(points2D[0].clone());

  for (let i = 1; i < points2D.length - 1; i++) {
    const prev = points2D[i - 1];
    const curr = points2D[i];
    const next = points2D[i + 1];

    const v1 = new THREE.Vector2().subVectors(prev, curr);
    const v2 = new THREE.Vector2().subVectors(next, curr);
    const len1 = v1.length();
    const len2 = v2.length();
    v1.normalize();
    v2.normalize();

    // Check if collinear (straight segment)
    const dot = v1.dot(v2);
    if (Math.abs(dot + 1) < 1e-3) {
      out.push(curr.clone());
      continue;
    }

    const r = Math.min(cornerRadius, len1 * 0.45, len2 * 0.45);
    const pStart = curr.clone().addScaledVector(v1, r);
    const pEnd = curr.clone().addScaledVector(v2, r);

    for (let s = 0; s <= arcSteps; s++) {
      const t = s / arcSteps;
      const omt = 1 - t;
      // Quadratic Bezier curve through (pStart, curr, pEnd)
      const pt = new THREE.Vector2(
        omt * omt * pStart.x + 2 * omt * t * curr.x + t * t * pEnd.x,
        omt * omt * pStart.y + 2 * omt * t * curr.y + t * t * pEnd.y
      );
      out.push(pt);
    }
  }

  out.push(points2D[points2D.length - 1].clone());
  return out;
}

/**
 * Builds a custom 2.5D rounded cylindrical ribbon mesh (domed top profile + rounded endcaps)
 * with smooth vertex-color gradient along the path and optional shimmer highlight.
 */
export class PipeRenderer {
  constructor(parentGroup) {
    this.group = new THREE.Group();
    this.group.position.z = 0.06;
    parentGroup.add(this.group);

    this.pipeRadius = 0.34;
    this.pipeHeight = 0.16;
    this.profileSegs = 9; // cross-section dome smoothness

    this.pipeMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.05
    });

    this.shadowMaterial = new THREE.MeshBasicMaterial({
      color: 0x0b3b17,
      transparent: true,
      opacity: 0.14,
      depthWrite: false
    });

    this.pipeMesh = null;
    this.shadowMesh = null;
    this.currentPathLen = 0;
    this.shimmerTime = -1;
    this.baseColors = null;
    this.vertexArcT = null;
  }

  disposeCurrent() {
    if (this.pipeMesh) {
      this.group.remove(this.pipeMesh);
      this.pipeMesh.geometry.dispose();
      this.pipeMesh = null;
    }
    if (this.shadowMesh) {
      this.group.remove(this.shadowMesh);
      this.shadowMesh.geometry.dispose();
      this.shadowMesh = null;
    }
    this.baseColors = null;
    this.vertexArcT = null;
  }

  update(worldPoints, totalCells = 49) {
    this.disposeCurrent();
    this.currentPathLen = worldPoints.length;
    if (worldPoints.length === 0) return;

    // Single cell: smooth circular dome pad under anchor 1
    if (worldPoints.length === 1) {
      const p = worldPoints[0];
      const geo = new THREE.SphereGeometry(
        this.pipeRadius,
        24,
        12,
        0,
        Math.PI * 2,
        0,
        Math.PI / 2
      );
      geo.rotateX(Math.PI / 2);
      geo.scale(1, 1, this.pipeHeight / this.pipeRadius);
      geo.translate(p.x, p.y, 0);

      const count = geo.attributes.position.count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = COLOR_START.r;
        colors[i * 3 + 1] = COLOR_START.g;
        colors[i * 3 + 2] = COLOR_START.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

      this.pipeMesh = new THREE.Mesh(geo, this.pipeMaterial);
      this.pipeMesh.position.z = 0.02;
      this.group.add(this.pipeMesh);
      return;
    }

    const centerline = buildRoundedCenterline(worldPoints, 0.36, 7);

    // Compute cumulative arc length
    const arcLengths = [0];
    let totalLen = 0;
    for (let i = 1; i < centerline.length; i++) {
      totalLen += centerline[i].distanceTo(centerline[i - 1]);
      arcLengths.push(totalLen);
    }

    // Scale color progression smoothly with actual progress toward full 49-cell completion
    const maxColorProgress = Math.min(1, Math.max(0.28, (worldPoints.length - 1) / (totalCells - 1)));

    const positions = [];
    const normals = [];
    const colors = [];
    const arcTList = [];
    const indices = [];

    const shadowPositions = [];
    const shadowIndices = [];

    const segs = this.profileSegs;
    const ringVerts = segs + 1;
    const tmpColor = new THREE.Color();

    // Precompute tangents and right-normals along centerline
    const tangents = [];
    for (let i = 0; i < centerline.length; i++) {
      let tx = 0;
      let ty = 0;
      if (i === 0) {
        tx = centerline[1].x - centerline[0].x;
        ty = centerline[1].y - centerline[0].y;
      } else if (i === centerline.length - 1) {
        tx = centerline[i].x - centerline[i - 1].x;
        ty = centerline[i].y - centerline[i - 1].y;
      } else {
        tx = centerline[i + 1].x - centerline[i - 1].x;
        ty = centerline[i + 1].y - centerline[i - 1].y;
      }
      const len = Math.hypot(tx, ty) || 1;
      tangents.push(new THREE.Vector2(tx / len, ty / len));
    }

    // Build extruded domed tube rings
    for (let i = 0; i < centerline.length; i++) {
      const pt = centerline[i];
      const tan = tangents[i];
      const right = new THREE.Vector2(tan.y, -tan.x);
      const tNorm = totalLen > 0 ? arcLengths[i] / totalLen : 0;
      samplePipeColor(tNorm * maxColorProgress, tmpColor);

      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI; // 0 (right) -> PI/2 (top) -> PI (left)
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const px = pt.x + right.x * (cosT * this.pipeRadius);
        const py = pt.y + right.y * (cosT * this.pipeRadius);
        const pz = sinT * this.pipeHeight;

        const nx = right.x * cosT;
        const ny = right.y * cosT;
        const nz = sinT * (this.pipeRadius / this.pipeHeight);
        const nLen = Math.hypot(nx, ny, nz) || 1;

        positions.push(px, py, pz);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
        arcTList.push(tNorm);
      }

      // Flat shadow strip
      shadowPositions.push(
        pt.x + right.x * (this.pipeRadius * 1.04),
        pt.y + right.y * (this.pipeRadius * 1.04),
        0,
        pt.x - right.x * (this.pipeRadius * 1.04),
        pt.y - right.y * (this.pipeRadius * 1.04),
        0
      );

      if (i > 0) {
        const prevRing = (i - 1) * ringVerts;
        const currRing = i * ringVerts;
        for (let s = 0; s < segs; s++) {
          const a = prevRing + s;
          const b = prevRing + s + 1;
          const c = currRing + s;
          const d = currRing + s + 1;
          indices.push(a, c, b);
          indices.push(b, c, d);
        }

        const sp = (i - 1) * 2;
        const sc = i * 2;
        shadowIndices.push(sp, sc, sp + 1);
        shadowIndices.push(sp + 1, sc, sc + 1);
      }
    }

    // Add smooth spherical half-dome endcaps at start & end
    const addEndCap = (centerPt, dir2D, colorVal, tVal) => {
      const capAzimuth = 10;
      const capElev = 5;
      const baseIndex = positions.length / 3;
      const right = new THREE.Vector2(dir2D.y, -dir2D.x);

      for (let e = 0; e <= capElev; e++) {
        const phi = (e / capElev) * (Math.PI / 2); // 0 (rim) -> PI/2 (apex)
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);

        for (let a = 0; a <= capAzimuth; a++) {
          const ang = (a / capAzimuth) * Math.PI - Math.PI / 2; // -PI/2 .. +PI/2 around dir2D
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);

          const dx = dir2D.x * cosA + right.x * sinA;
          const dy = dir2D.y * cosA + right.y * sinA;

          const px = centerPt.x + dx * (cosP * this.pipeRadius);
          const py = centerPt.y + dy * (cosP * this.pipeRadius);
          const pz = sinP * this.pipeHeight;

          const nx = dx * cosP;
          const ny = dy * cosP;
          const nz = sinP * (this.pipeRadius / this.pipeHeight);
          const nLen = Math.hypot(nx, ny, nz) || 1;

          positions.push(px, py, pz);
          normals.push(nx / nLen, ny / nLen, nz / nLen);
          colors.push(colorVal.r, colorVal.g, colorVal.b);
          arcTList.push(tVal);
        }
      }

      const rowStride = capAzimuth + 1;
      for (let e = 0; e < capElev; e++) {
        for (let a = 0; a < capAzimuth; a++) {
          const i0 = baseIndex + e * rowStride + a;
          const i1 = i0 + 1;
          const i2 = i0 + rowStride;
          const i3 = i2 + 1;
          indices.push(i0, i1, i2);
          indices.push(i1, i3, i2);
        }
      }
    };

    const startColor = samplePipeColor(0, new THREE.Color());
    const endColor = samplePipeColor(maxColorProgress, new THREE.Color());

    addEndCap(centerline[0], tangents[0].clone().negate(), startColor, 0);
    addEndCap(
      centerline[centerline.length - 1],
      tangents[tangents.length - 1].clone(),
      endColor,
      1
    );

    const pipeGeo = new THREE.BufferGeometry();
    pipeGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    pipeGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    pipeGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    pipeGeo.setIndex(indices);

    this.baseColors = new Float32Array(colors);
    this.vertexArcT = new Float32Array(arcTList);

    this.pipeMesh = new THREE.Mesh(pipeGeo, this.pipeMaterial);
    this.pipeMesh.position.z = 0.02;
    this.group.add(this.pipeMesh);

    const shadowGeo = new THREE.BufferGeometry();
    shadowGeo.setAttribute('position', new THREE.Float32BufferAttribute(shadowPositions, 3));
    shadowGeo.setIndex(shadowIndices);
    this.shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMaterial);
    this.shadowMesh.position.set(0.03, -0.05, -0.03);
    this.group.add(this.shadowMesh);
  }

  triggerWinShimmer() {
    this.shimmerTime = 0;
  }

  tick(dt) {
    if (this.shimmerTime >= 0 && this.pipeMesh && this.baseColors && this.vertexArcT) {
      this.shimmerTime += dt * 1.15;
      const colorAttr = this.pipeMesh.geometry.attributes.color;
      const arr = colorAttr.array;
      const waveCenter = this.shimmerTime * 1.35 - 0.2;

      for (let i = 0; i < this.vertexArcT.length; i++) {
        const dist = Math.abs(this.vertexArcT[i] - waveCenter);
        const boost = Math.max(0, 1 - dist / 0.16) * 0.32;
        arr[i * 3] = Math.min(1, this.baseColors[i * 3] + boost);
        arr[i * 3 + 1] = Math.min(1, this.baseColors[i * 3 + 1] + boost);
        arr[i * 3 + 2] = Math.min(1, this.baseColors[i * 3 + 2] + boost * 0.55);
      }
      colorAttr.needsUpdate = true;

      if (this.shimmerTime > 1.2) {
        // Restore crisp base gradient
        arr.set(this.baseColors);
        colorAttr.needsUpdate = true;
        this.shimmerTime = -1;
      }
    }
  }
}
