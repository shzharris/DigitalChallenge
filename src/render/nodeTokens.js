import * as THREE from 'three';

function createNumberTexture(num) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Deep matte obsidian circle background
  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.48, 0, Math.PI * 2);
  ctx.fillStyle = '#0d0f12';
  ctx.fill();

  // Subtle top glossy highlight arc for 2.5D polish
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, 'rgba(255,255,255,0.16)');
  grad.addColorStop(0.42, 'rgba(255,255,255,0.02)');
  grad.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Crisp bold white numeral
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fontSize = num >= 10 ? 114 : 132;
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif`;
  ctx.fillText(String(num), size / 2, size / 2 + 4);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export class NodeTokenManager {
  constructor(parentGroup) {
    this.group = new THREE.Group();
    this.group.position.z = 0.42;
    parentGroup.add(this.group);

    this.tokens = new Map(); // num -> { root, bounce, ring }
    this.startRing = null;
    this.elapsed = 0;
  }

  clear() {
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => {
              if (m.map) m.map.dispose();
              m.dispose();
            });
          } else {
            if (obj.material.map) obj.material.map.dispose();
            obj.material.dispose();
          }
        }
      });
    }
    this.tokens.clear();
    this.startRing = null;
  }

  buildForLevel(anchors, gridToWorld) {
    this.clear();

    const tokenRadius = 0.315;
    const tokenDepth = 0.05;

    for (const [numStr, [r, c]] of Object.entries(anchors)) {
      const num = Number(numStr);
      const pos = gridToWorld(r, c);
      const root = new THREE.Group();
      root.position.set(pos.x, pos.y, 0);

      // Ultra-subtle shadow beneath token
      const shadowGeo = new THREE.CircleGeometry(tokenRadius * 1.04, 32);
      const shadowMat = new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.08,
        depthWrite: false
      });
      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.position.set(0.015, -0.025, -0.03);
      root.add(shadow);

      // 3D beveled-feel cylinder body
      const cylGeo = new THREE.CylinderGeometry(tokenRadius, tokenRadius * 1.02, tokenDepth, 36);
      cylGeo.rotateX(Math.PI / 2);
      const sideMat = new THREE.MeshStandardMaterial({
        color: 0x16191f,
        roughness: 0.45,
        metalness: 0.1
      });
      const topTex = createNumberTexture(num);
      const topMat = new THREE.MeshBasicMaterial({
        map: topTex,
        transparent: true
      });
      const body = new THREE.Mesh(cylGeo, [sideMat, topMat, sideMat]);
      root.add(body);

      // Crisp top cap disc (guarantees exact upright numeral orientation)
      const faceGeo = new THREE.CircleGeometry(tokenRadius * 0.99, 36);
      const face = new THREE.Mesh(faceGeo, topMat);
      face.position.z = tokenDepth / 2 + 0.002;
      root.add(face);

      // Breathing green ring around anchor 1 (matches Fig 1)
      let ring = null;
      if (num === 1) {
        const ringGeo = new THREE.RingGeometry(tokenRadius * 1.02, tokenRadius * 1.24, 48);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0x5bc91e,
          transparent: true,
          opacity: 0.95,
          depthWrite: false
        });
        ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.z = -0.01;
        root.add(ring);
        this.startRing = ring;
      }

      this.group.add(root);
      this.tokens.set(num, { root, bounce: 0, ring });
    }
  }

  pulseAnchor(num) {
    const entry = this.tokens.get(num);
    if (entry) {
      entry.bounce = 1;
    }
  }

  setStartRingVisible(visible) {
    if (this.startRing) {
      this.startRing.visible = visible;
    }
  }

  tick(dt) {
    this.elapsed += dt;

    if (this.startRing && this.startRing.visible) {
      const s = 1 + Math.sin(this.elapsed * 3.6) * 0.055;
      this.startRing.scale.set(s, s, 1);
      this.startRing.material.opacity = 0.82 + Math.sin(this.elapsed * 3.6) * 0.18;
    }

    for (const entry of this.tokens.values()) {
      if (entry.bounce > 0) {
        entry.bounce = Math.max(0, entry.bounce - dt * 4.5);
        const s = 1 + Math.sin(entry.bounce * Math.PI) * 0.18;
        entry.root.scale.set(s, s, 1);
      }
    }
  }
}
