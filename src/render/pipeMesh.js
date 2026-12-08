import * as THREE from 'three';

// Exact luminous fresh-green -> vibrant grass-green -> clean emerald palette matching reference
const COLOR_START = new THREE.Color('#64d22e');
const COLOR_MID = new THREE.Color('#32b938');
const COLOR_END = new THREE.Color('#0f9b3f');

function samplePipeColor(t, outColor) {
  if (t < 0.5) {
    outColor.copy(COLOR_START).lerp(COLOR_MID, t * 2);
  } else {
    outColor.copy(COLOR_MID).lerp(COLOR_END, (t - 0.5) * 2);
  }
  return outColor;
}

/**
 * Converts a 2D polyline into a crisp architectural polyline with tight inner fillets
 * so outer corners are plump rounded arcs while inner corners remain clean and sharp.
 */
function buildRoundedCenterline(points2D, cornerRadius = 0.12, arcSteps = 8) {
  if (points2D.length <= 1) return points2D.slice();

  const out = [points2D[0].clone()];

  for (let i = 1; i < points2D.length - 1; i++) {
    const prev = points2D[i - 1];
    const curr = points2D[i];
    const next = points2D[i + 1];

    const v1 = new THREE.Vector2().subVectors(prev, curr);
    const v2 = new THREE.Vector2().subVectors(next, curr);
    const len1 = v1.length();
    const len2 = v2.length();
    if (len1 < 1e-4 || len2 < 1e-4) continue;
    v1.divideScalar(len1);
    v2.divideScalar(len2);

    const dot = v1.dot(v2);
    if (Math.abs(dot + 1) < 1e-3) {
      out.push(curr.clone());
      continue;
    }

    const r = Math.min(cornerRadius, len1 * 0.42, len2 * 0.42);
    const pStart = curr.clone().addScaledVector(v1, r);
    const pEnd = curr.clone().addScaledVector(v2, r);

    for (let s = 0; s <= arcSteps; s++) {
      const t = s / arcSteps;
      const omt = 1 - t;
      out.push(
        new THREE.Vector2(
          omt * omt * pStart.x + 2 * omt * t * curr.x + t * t * pEnd.x,
          omt * omt * pStart.y + 2 * omt * t * curr.y + t * t * pEnd.y
        )
      );
    }
  }

  out.push(points2D[points2D.length - 1].clone());
  return out;
}

const TUBE_VERTEX_SHADER = /* glsl */ `
  attribute vec3 color;
  attribute float arcT;

  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vArcT;

  void main() {
    vNormal = normalize(normalMatrix * normal);
    vColor = color;
    vArcT = arcT;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const TUBE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uShimmerCenter;
  uniform float uShimmerActive;

  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vArcT;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 L = normalize(vec3(-0.25, 0.35, 0.90));

    // Clean, luminous modern 2.5D shading: preserves true vibrant green without dark muddy rims
    float ndl = max(dot(N, L), 0.0);
    float bevel = mix(0.93, 1.03, pow(clamp(N.z, 0.0, 1.0), 0.45));
    vec3 lit = vColor * bevel * (0.94 + 0.09 * ndl);

    // Whisper-soft satin sheen (keeps 2.5D tactile elegance without plastic white stripes)
    vec3 H = normalize(L + V);
    float sheen = pow(max(dot(N, H), 0.0), 20.0) * 0.06;
    lit += vec3(0.95, 1.0, 0.96) * sheen;

    // Celebratory win shimmer wave sweeping from 1 -> N
    if (uShimmerActive > 0.5) {
      float dist = abs(vArcT - uShimmerCenter);
      float boost = max(0.0, 1.0 - dist / 0.15) * 0.28;
      lit += vec3(0.9, 1.0, 0.92) * boost;
    }

    gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * Crisp 2.5D Satin Pipe Renderer:
 * - Vibrant, pure fresh-green -> emerald gradient matching reference aesthetics.
 * - True semicircular rounded endcaps at both start and end.
 * - Continuous pixel-smooth forward & backward tip gliding synced to rAF.
 */
export class PipeRenderer {
  constructor(parentGroup) {
    this.group = new THREE.Group();
    this.group.position.z = 0.06;
    parentGroup.add(this.group);

    this.pipeRadius = 0.355;
    this.pipeHeight = 0.14;
    this.profileSegs = 12;

    this.pipeMaterial = new THREE.ShaderMaterial({
      vertexShader: TUBE_VERTEX_SHADER,
      fragmentShader: TUBE_FRAGMENT_SHADER,
      uniforms: {
        uShimmerCenter: { value: -1.0 },
        uShimmerActive: { value: 0.0 }
      }
    });

    this.shadowMaterial = new THREE.MeshBasicMaterial({
      color: 0x0b4a1e,
      transparent: true,
      opacity: 0.06,
      depthWrite: false
    });

    this.pipeMesh = null;
    this.shadowMesh = null;

    this.basePoints = [];
    this.totalCells = 49;

    this.targetTipOffset = new THREE.Vector2(0, 0);
    this.currentTipOffset = new THREE.Vector2(0, 0);
    this.lastRenderedOffset = new THREE.Vector2(999, 999);
    this.isDirty = false;

    this.shimmerTime = -1;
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
  }

  update(worldPoints, totalCells = 49) {
    const prevLen = this.basePoints.length;
    const prevWorldTip =
      prevLen > 0
        ? this.basePoints[prevLen - 1].clone().add(this.currentTipOffset)
        : null;

    this.basePoints = worldPoints.map((p) => p.clone());
    this.totalCells = totalCells;

    if (worldPoints.length === 0) {
      this.currentTipOffset.set(0, 0);
      this.targetTipOffset.set(0, 0);
    } else if (prevWorldTip && Math.abs(worldPoints.length - prevLen) === 1) {
      const newHead = this.basePoints[this.basePoints.length - 1];
      const delta = prevWorldTip.sub(newHead);
      if (delta.length() > 0.92) {
        delta.setLength(0.92);
      }
      this.currentTipOffset.copy(delta);
    } else if (worldPoints.length !== prevLen) {
      this.currentTipOffset.set(0, 0);
      this.targetTipOffset.set(0, 0);
    }

    this.isDirty = true;
  }

  setPointerPull(worldPos, isDrawing, canStepDir = null) {
    if (!isDrawing || this.basePoints.length === 0 || !worldPos) {
      this.targetTipOffset.set(0, 0);
      return;
    }

    const head = this.basePoints[this.basePoints.length - 1];
    const dx = worldPos.x - head.x;
    const dy = worldPos.y - head.y;
    const maxPull = 0.46;

    let axisX = 0;
    let axisY = 0;
    let amount = 0;

    if (Math.abs(dx) >= Math.abs(dy)) {
      axisX = dx >= 0 ? 1 : -1;
      amount = Math.min(maxPull, Math.abs(dx));
    } else {
      axisY = dy >= 0 ? 1 : -1;
      amount = Math.min(maxPull, Math.abs(dy));
    }

    if (amount < 0.03) {
      this.targetTipOffset.set(0, 0);
      return;
    }

    if (this.basePoints.length >= 2) {
      const prev = this.basePoints[this.basePoints.length - 2];
      const backX = Math.sign(prev.x - head.x);
      const backY = Math.sign(prev.y - head.y);
      if (axisX === backX && axisY === backY) {
        this.targetTipOffset.set(axisX * amount, axisY * amount);
        return;
      }
    }

    if (canStepDir) {
      const dCol = axisX;
      const dRow = -axisY;
      if (!canStepDir(dRow, dCol)) {
        this.targetTipOffset.set(0, 0);
        return;
      }
    }

    this.targetTipOffset.set(axisX * amount, axisY * amount);
  }

  rebuildMesh() {
    this.disposeCurrent();
    this.isDirty = false;
    this.lastRenderedOffset.copy(this.currentTipOffset);

    const countPts = this.basePoints.length;
    if (countPts === 0) return;

    const effectivePoints = this.basePoints.map((p) => p.clone());
    const tipDist = this.currentTipOffset.length();

    if (tipDist > 0.008) {
      const head = effectivePoints[effectivePoints.length - 1];
      const pulled = head.clone().add(this.currentTipOffset);

      if (effectivePoints.length >= 2) {
        const prev = effectivePoints[effectivePoints.length - 2];
        const segVec = new THREE.Vector2().subVectors(head, prev);
        const segLen = segVec.length();
        const segDir = segLen > 1e-4 ? segVec.clone().divideScalar(segLen) : new THREE.Vector2(1, 0);
        const pullDir = this.currentTipOffset.clone().normalize();
        const alignment = segDir.dot(pullDir);

        if (alignment > 0.9) {
          effectivePoints[effectivePoints.length - 1] = pulled;
        } else if (alignment < -0.9) {
          if (tipDist < segLen - 0.02) {
            effectivePoints[effectivePoints.length - 1] = pulled;
          } else {
            effectivePoints.pop();
          }
        } else {
          effectivePoints.push(pulled);
        }
      } else {
        effectivePoints.push(pulled);
      }
    }

    if (effectivePoints.length === 1) {
      const p = effectivePoints[0];
      const geo = new THREE.SphereGeometry(
        this.pipeRadius,
        32,
        12,
        0,
        Math.PI * 2,
        0,
        Math.PI / 2
      );
      geo.rotateX(Math.PI / 2);
      geo.scale(1, 1, this.pipeHeight / this.pipeRadius);
      geo.translate(p.x, p.y, 0);

      const vCount = geo.attributes.position.count;
      const colors = new Float32Array(vCount * 3);
      const arcTs = new Float32Array(vCount);
      for (let i = 0; i < vCount; i++) {
        colors[i * 3] = COLOR_START.r;
        colors[i * 3 + 1] = COLOR_START.g;
        colors[i * 3 + 2] = COLOR_START.b;
        arcTs[i] = 0;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('arcT', new THREE.BufferAttribute(arcTs, 1));

      this.pipeMesh = new THREE.Mesh(geo, this.pipeMaterial);
      this.pipeMesh.position.z = 0.02;
      this.group.add(this.pipeMesh);
      return;
    }

    const centerline = buildRoundedCenterline(effectivePoints, 0.12, 8);

    const arcLengths = [0];
    let totalLen = 0;
    for (let i = 1; i < centerline.length; i++) {
      totalLen += centerline[i].distanceTo(centerline[i - 1]);
      arcLengths.push(totalLen);
    }

    const maxColorProgress = Math.min(
      1,
      Math.max(0.28, (countPts - 1) / (this.totalCells - 1))
    );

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

    for (let i = 0; i < centerline.length; i++) {
      const pt = centerline[i];
      const tan = tangents[i];
      const right = new THREE.Vector2(tan.y, -tan.x);
      const tNorm = totalLen > 0 ? arcLengths[i] / totalLen : 0;
      samplePipeColor(tNorm * maxColorProgress, tmpColor);

      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const px = pt.x + right.x * (cosT * this.pipeRadius);
        const py = pt.y + right.y * (cosT * this.pipeRadius);
        const pz = sinT * this.pipeHeight;

        const nx = right.x * cosT;
        const ny = right.y * cosT;
        const nz = sinT;
        const nLen = Math.hypot(nx, ny, nz) || 1;

        positions.push(px, py, pz);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
        arcTList.push(tNorm);
      }

      shadowPositions.push(
        pt.x + right.x * (this.pipeRadius * 1.03),
        pt.y + right.y * (this.pipeRadius * 1.03),
        0,
        pt.x - right.x * (this.pipeRadius * 1.03),
        pt.y - right.y * (this.pipeRadius * 1.03),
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

    const addSemicircularCap = (centerPt, outDir, colorVal, tVal) => {
      const capAzimuth = 16;
      const capElev = 8;
      const baseIndex = positions.length / 3;

      const u = outDir.clone().normalize();
      const v = new THREE.Vector2(-u.y, u.x);

      for (let e = 0; e <= capElev; e++) {
        const phi = (e / capElev) * (Math.PI / 2);
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);

        for (let a = 0; a <= capAzimuth; a++) {
          const ang = -Math.PI / 2 + (a / capAzimuth) * Math.PI;
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);

          const dx = u.x * cosA + v.x * sinA;
          const dy = u.y * cosA + v.y * sinA;

          const px = centerPt.x + dx * (cosP * this.pipeRadius);
          const py = centerPt.y + dy * (cosP * this.pipeRadius);
          const pz = sinP * this.pipeHeight;

          const nx = dx * cosP;
          const ny = dy * cosP;
          const nz = sinP;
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
          indices.push(i0, i1, i3);
          indices.push(i0, i3, i2);
        }
      }

      const sCenterIdx = shadowPositions.length / 3;
      shadowPositions.push(centerPt.x, centerPt.y, 0);
      const sRadius = this.pipeRadius * 1.03;
      for (let a = 0; a <= capAzimuth; a++) {
        const ang = -Math.PI / 2 + (a / capAzimuth) * Math.PI;
        const dx = u.x * Math.cos(ang) + v.x * Math.sin(ang);
        const dy = u.y * Math.cos(ang) + v.y * Math.sin(ang);
        shadowPositions.push(centerPt.x + dx * sRadius, centerPt.y + dy * sRadius, 0);
        if (a > 0) {
          shadowIndices.push(sCenterIdx, sCenterIdx + a, sCenterIdx + a + 1);
        }
      }
    };

    const startColor = samplePipeColor(0, new THREE.Color());
    const endColor = samplePipeColor(maxColorProgress, new THREE.Color());

    addSemicircularCap(centerline[0], tangents[0].clone().negate(), startColor, 0);
    addSemicircularCap(
      centerline[centerline.length - 1],
      tangents[tangents.length - 1].clone(),
      endColor,
      1
    );

    const pipeGeo = new THREE.BufferGeometry();
    pipeGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    pipeGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    pipeGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    pipeGeo.setAttribute('arcT', new THREE.Float32BufferAttribute(arcTList, 1));
    pipeGeo.setIndex(indices);

    this.pipeMesh = new THREE.Mesh(pipeGeo, this.pipeMaterial);
    this.pipeMesh.position.z = 0.02;
    this.group.add(this.pipeMesh);

    const shadowGeo = new THREE.BufferGeometry();
    shadowGeo.setAttribute('position', new THREE.Float32BufferAttribute(shadowPositions, 3));
    shadowGeo.setIndex(shadowIndices);
    this.shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMaterial);
    this.shadowMesh.position.set(0.02, -0.03, -0.03);
    this.group.add(this.shadowMesh);
  }

  triggerWinShimmer() {
    this.shimmerTime = 0;
    this.pipeMaterial.uniforms.uShimmerActive.value = 1.0;
  }

  tick(dt) {
    if (this.basePoints.length > 0) {
      const lerpFactor = 1 - Math.exp(-26 * dt);
      this.currentTipOffset.lerp(this.targetTipOffset, lerpFactor);
      if (this.currentTipOffset.distanceTo(this.targetTipOffset) < 0.002) {
        this.currentTipOffset.copy(this.targetTipOffset);
      }
      if (this.isDirty || this.currentTipOffset.distanceTo(this.lastRenderedOffset) > 0.0025) {
        this.rebuildMesh();
      }
    } else if (this.isDirty) {
      this.rebuildMesh();
    }

    if (this.shimmerTime >= 0) {
      this.shimmerTime += dt * 1.05;
      this.pipeMaterial.uniforms.uShimmerCenter.value = this.shimmerTime * 1.35 - 0.18;
      if (this.shimmerTime > 1.25) {
        this.shimmerTime = -1;
        this.pipeMaterial.uniforms.uShimmerActive.value = 0.0;
      }
    }
  }
}
