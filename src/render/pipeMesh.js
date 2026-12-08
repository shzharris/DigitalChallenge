import * as THREE from 'three';

const COLOR_START = new THREE.Color('#68dc1f');
const COLOR_MID = new THREE.Color('#2ec037');
const COLOR_END = new THREE.Color('#0c9237');

function samplePipeColor(t, outColor) {
  if (t < 0.5) {
    outColor.copy(COLOR_START).lerp(COLOR_MID, t * 2);
  } else {
    outColor.copy(COLOR_MID).lerp(COLOR_END, (t - 0.5) * 2);
  }
  return outColor;
}

/**
 * Converts a 2D polyline into a smooth rounded-corner polyline.
 */
function buildRoundedCenterline(points2D, cornerRadius = 0.37, arcSteps = 9) {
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

    const r = Math.min(cornerRadius, len1 * 0.46, len2 * 0.46);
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
    // Primary key light from upper-left to sculpt true 3D cylindrical tube volume
    vec3 L1 = normalize(vec3(-0.42, 0.56, 0.71));
    // Soft bounce light from lower-right
    vec3 L2 = normalize(vec3(0.45, -0.50, 0.74));

    float ndl1 = max(dot(N, L1), 0.0);
    float ndl2 = max(dot(N, L2), 0.0);

    // Cylindrical edge depth darkening (makes the pipe look unmistakably round & tubular)
    float edgeAO = mix(0.68, 1.04, pow(clamp(N.z, 0.0, 1.0), 0.55));

    // Diffuse lighting
    vec3 lit = vColor * edgeAO * (0.58 + 0.44 * ndl1 + 0.14 * ndl2);

    // Crisp glossy specular streak running along the top-left ridge of the 3D tube
    vec3 H = normalize(L1 + V);
    float specBroad = pow(max(dot(N, H), 0.0), 14.0) * 0.24;
    float specCrisp = pow(max(dot(N, H), 0.0), 56.0) * 0.36;
    lit += vec3(0.88, 1.0, 0.90) * (specBroad + specCrisp);

    // Subtle fresnel rim sheen along outer edges
    float rim = pow(1.0 - clamp(N.z, 0.0, 1.0), 2.4) * 0.10;
    lit += vec3(0.75, 1.0, 0.80) * rim;

    // Celebratory win shimmer wave sweeping from 1 -> N
    if (uShimmerActive > 0.5) {
      float dist = abs(vArcT - uShimmerCenter);
      float boost = max(0.0, 1.0 - dist / 0.15) * 0.42;
      lit += vec3(0.85, 1.0, 0.85) * boost;
    }

    gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
  }
`;

/**
 * 2.5D Glossy Cylindrical Pipe Renderer with continuous elastic tip tracking.
 */
export class PipeRenderer {
  constructor(parentGroup) {
    this.group = new THREE.Group();
    this.group.position.z = 0.06;
    parentGroup.add(this.group);

    this.pipeRadius = 0.345;
    this.pipeHeight = 0.28;
    this.profileSegs = 14;

    this.pipeMaterial = new THREE.ShaderMaterial({
      vertexShader: TUBE_VERTEX_SHADER,
      fragmentShader: TUBE_FRAGMENT_SHADER,
      uniforms: {
        uShimmerCenter: { value: -1.0 },
        uShimmerActive: { value: 0.0 }
      }
    });

    this.shadowMaterial = new THREE.MeshBasicMaterial({
      color: 0x093514,
      transparent: true,
      opacity: 0.16,
      depthWrite: false
    });

    this.pipeMesh = null;
    this.shadowMesh = null;

    this.basePoints = [];
    this.totalCells = 49;

    // Smooth tip interpolation state
    this.targetTipOffset = new THREE.Vector2(0, 0);
    this.currentTipOffset = new THREE.Vector2(0, 0);
    this.lastRenderedOffset = new THREE.Vector2(999, 999);
    this.needsRebuild = false;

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
    const prevHead = prevLen > 0 ? this.basePoints[prevLen - 1] : null;
    const nextHead = worldPoints.length > 0 ? worldPoints[worldPoints.length - 1] : null;

    this.basePoints = worldPoints.map((p) => p.clone());
    this.totalCells = totalCells;

    // When advancing by 1 cell, start tip slightly behind the new center so it glides into place smoothly
    if (prevHead && nextHead && worldPoints.length === prevLen + 1) {
      const dx = prevHead.x - nextHead.x;
      const dy = prevHead.y - nextHead.y;
      this.currentTipOffset.set(dx * 0.45, dy * 0.45);
    } else if (worldPoints.length === 0) {
      this.currentTipOffset.set(0, 0);
      this.targetTipOffset.set(0, 0);
    }

    this.needsRebuild = true;
    this.rebuildMesh();
  }

  /**
   * Smoothly pulls the pipe tip slightly toward the live pointer along the dominant axis while dragging.
   */
  setPointerPull(worldPos, isDrawing) {
    if (!isDrawing || this.basePoints.length === 0 || !worldPos) {
      this.targetTipOffset.set(0, 0);
      return;
    }
    const head = this.basePoints[this.basePoints.length - 1];
    const dx = worldPos.x - head.x;
    const dy = worldPos.y - head.y;
    const maxPull = 0.36;

    // Constrain elastic pull to dominant orthogonal direction for crisp tube feel
    if (Math.abs(dx) >= Math.abs(dy)) {
      this.targetTipOffset.set(Math.max(-maxPull, Math.min(maxPull, dx * 0.65)), 0);
    } else {
      this.targetTipOffset.set(0, Math.max(-maxPull, Math.min(maxPull, dy * 0.65)));
    }
  }

  rebuildMesh() {
    this.disposeCurrent();
    this.needsRebuild = false;
    this.lastRenderedOffset.copy(this.currentTipOffset);

    const countPts = this.basePoints.length;
    if (countPts === 0) return;

    // Build effective points including smooth elastic tip
    const effectivePoints = this.basePoints.map((p) => p.clone());
    const tipDist = this.currentTipOffset.length();
    if (tipDist > 0.012) {
      const head = effectivePoints[effectivePoints.length - 1];
      const pulled = head.clone().add(this.currentTipOffset);
      // If pulled in same/opposite direction of last segment, just move last point; else append smooth elbow
      if (effectivePoints.length >= 2) {
        const prev = effectivePoints[effectivePoints.length - 2];
        const segDir = new THREE.Vector2().subVectors(head, prev).normalize();
        const pullDir = this.currentTipOffset.clone().normalize();
        if (Math.abs(segDir.dot(pullDir)) > 0.9) {
          effectivePoints[effectivePoints.length - 1] = pulled;
        } else {
          effectivePoints.push(pulled);
        }
      } else {
        effectivePoints.push(pulled);
      }
    }

    // Single stationary point: glossy 3D half-sphere cap
    if (effectivePoints.length === 1) {
      const p = effectivePoints[0];
      const geo = new THREE.SphereGeometry(
        this.pipeRadius,
        28,
        14,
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

    const centerline = buildRoundedCenterline(effectivePoints, 0.37, 8);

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
        pt.x + right.x * (this.pipeRadius * 1.06),
        pt.y + right.y * (this.pipeRadius * 1.06),
        0,
        pt.x - right.x * (this.pipeRadius * 1.06),
        pt.y - right.y * (this.pipeRadius * 1.06),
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

    const addEndCap = (centerPt, dir2D, colorVal, tVal) => {
      const capAzimuth = 12;
      const capElev = 6;
      const baseIndex = positions.length / 3;
      const right = new THREE.Vector2(dir2D.y, -dir2D.x);

      for (let e = 0; e <= capElev; e++) {
        const phi = (e / capElev) * (Math.PI / 2);
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);

        for (let a = 0; a <= capAzimuth; a++) {
          const ang = (a / capAzimuth) * Math.PI - Math.PI / 2;
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);

          const dx = dir2D.x * cosA + right.x * sinA;
          const dy = dir2D.y * cosA + right.y * sinA;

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
    pipeGeo.setAttribute('arcT', new THREE.Float32BufferAttribute(arcTList, 1));
    pipeGeo.setIndex(indices);

    this.pipeMesh = new THREE.Mesh(pipeGeo, this.pipeMaterial);
    this.pipeMesh.position.z = 0.02;
    this.group.add(this.pipeMesh);

    const shadowGeo = new THREE.BufferGeometry();
    shadowGeo.setAttribute('position', new THREE.Float32BufferAttribute(shadowPositions, 3));
    shadowGeo.setIndex(shadowIndices);
    this.shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMaterial);
    this.shadowMesh.position.set(0.04, -0.06, -0.03);
    this.group.add(this.shadowMesh);
  }

  triggerWinShimmer() {
    this.shimmerTime = 0;
    this.pipeMaterial.uniforms.uShimmerActive.value = 1.0;
  }

  tick(dt) {
    // Smooth exponential interpolation for silky elastic tip tracking
    if (this.basePoints.length > 0) {
      const lerpFactor = 1 - Math.exp(-22 * dt);
      this.currentTipOffset.lerp(this.targetTipOffset, lerpFactor);
      if (this.currentTipOffset.distanceTo(this.lastRenderedOffset) > 0.004) {
        this.rebuildMesh();
      }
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
