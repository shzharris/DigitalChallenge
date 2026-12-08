import * as THREE from 'three';
import { PipeRenderer } from './pipeMesh.js';
import { NodeTokenManager } from './nodeTokens.js';

function createRoundedRectShape(width, height, radius) {
  const shape = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  shape.moveTo(x + radius, y);
  shape.lineTo(x + width - radius, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + radius);
  shape.lineTo(x + width, y + height - radius);
  shape.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  shape.lineTo(x + radius, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  return shape;
}

/**
 * Creates a 1x1 cell tile shape that smoothly clips any outer board corner radius.
 */
function createCellTileShape(row, col, size, cornerRadius) {
  const half = 0.5;
  const shape = new THREE.Shape();
  const rTL = row === 0 && col === 0 ? cornerRadius : 0;
  const rTR = row === 0 && col === size - 1 ? cornerRadius : 0;
  const rBR = row === size - 1 && col === size - 1 ? cornerRadius : 0;
  const rBL = row === size - 1 && col === 0 ? cornerRadius : 0;

  // Three.js Y points up: top is +half, bottom is -half
  shape.moveTo(-half + rBL, -half);
  shape.lineTo(half - rBR, -half);
  if (rBR > 0) shape.quadraticCurveTo(half, -half, half, -half + rBR);
  shape.lineTo(half, half - rTR);
  if (rTR > 0) shape.quadraticCurveTo(half, half, half - rTR, half);
  shape.lineTo(-half + rTL, half);
  if (rTL > 0) shape.quadraticCurveTo(-half, half, -half, half - rTL);
  shape.lineTo(-half, -half + rBL);
  if (rBL > 0) shape.quadraticCurveTo(-half, -half, -half + rBL, -half);
  return shape;
}

export class BoardScene {
  constructor(container) {
    this.container = container;
    this.size = 7;
    this.boardPadding = 0.14;
    this.worldSpan = this.size + this.boardPadding * 2;
    this.cornerRadius = 0.52;

    this.scene = new THREE.Scene();

    const halfSpan = this.worldSpan / 2;
    this.camera = new THREE.OrthographicCamera(
      -halfSpan,
      halfSpan,
      halfSpan,
      -halfSpan,
      0.1,
      50
    );
    this.camera.position.set(0, 0, 12);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // Balanced 2.5D lighting: bright airy fill + subtle top-left directional highlight
    const ambient = new THREE.AmbientLight(0xffffff, 0.86);
    this.scene.add(ambient);

    const dirLight = new THREE.DirectionalLight(0xffffff, 0.52);
    dirLight.position.set(-4, 6, 12);
    this.scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0xdfffe4, 0.18);
    rimLight.position.set(5, -5, 8);
    this.scene.add(rimLight);

    this.boardGroup = new THREE.Group();
    this.scene.add(this.boardGroup);

    this.cellTiles = []; // [r][c] -> { mesh, targetOpacity, currentOpacity }
    this.gridLines = null;
    this.borderLine = null;
    this.gridTargetOpacity = 1;
    this.gridCurrentOpacity = 1;

    this.hintPulseMeshes = [];
    this.confetti = [];

    this.buildStaticBoard();

    this.pipeRenderer = new PipeRenderer(this.boardGroup);
    this.tokenManager = new NodeTokenManager(this.boardGroup);

    this.handleResize();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame((now) => this.animate(now));
  }

  gridToWorld(r, c) {
    const x = c - (this.size - 1) / 2;
    const y = (this.size - 1) / 2 - r;
    return new THREE.Vector2(x, y);
  }

  /**
   * Converts client pointer coordinates to Three.js world Vector2.
   */
  clientToWorld(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);

    const worldX = nx * (this.worldSpan / 2);
    const worldY = ny * (this.worldSpan / 2);
    return new THREE.Vector2(worldX, worldY);
  }

  /**
   * Converts client pointer coordinates to exact [row, col] or null if outside board.
   * When clampToBoard is true (used during active drag), clamps cursor to board edge so
   * fast mouse swipes near the border never break or drop the stroke.
   */
  clientToGrid(clientX, clientY, clampToBoard = false) {
    const world = this.clientToWorld(clientX, clientY);
    if (!world) return null;

    let col = Math.floor(world.x + this.size / 2);
    let row = Math.floor(this.size / 2 - world.y);

    if (clampToBoard) {
      row = Math.max(0, Math.min(this.size - 1, row));
      col = Math.max(0, Math.min(this.size - 1, col));
      return [row, col];
    }

    if (row < 0 || row >= this.size || col < 0 || col >= this.size) {
      return null;
    }
    return [row, col];
  }

  setPointerPull(clientX, clientY, isDrawing, canStepDir = null) {
    if (!isDrawing) {
      this.pipeRenderer.setPointerPull(null, false, null);
      return;
    }
    const world = this.clientToWorld(clientX, clientY);
    this.pipeRenderer.setPointerPull(world, true, canStepDir);
  }

  buildStaticBoard() {
    // 1. White rounded board background
    const bgShape = createRoundedRectShape(this.size, this.size, this.cornerRadius);
    const bgGeo = new THREE.ShapeGeometry(bgShape, 24);
    const bgMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const bgMesh = new THREE.Mesh(bgGeo, bgMat);
    bgMesh.position.z = 0;
    this.boardGroup.add(bgMesh);

    // 2. 49 mint-green highlight tiles (clipped to board corner radius at the 4 corners)
    this.cellTiles = Array.from({ length: this.size }, () => []);
    for (let r = 0; r < this.size; r++) {
      for (let c = 0; c < this.size; c++) {
        const shape = createCellTileShape(r, c, this.size, this.cornerRadius);
        const geo = new THREE.ShapeGeometry(shape, 16);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xd9f7d6,
          transparent: true,
          opacity: 0,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(geo, mat);
        const pos = this.gridToWorld(r, c);
        mesh.position.set(pos.x, pos.y, 0.01);
        this.boardGroup.add(mesh);
        this.cellTiles[r][c] = { mesh, targetOpacity: 0, currentOpacity: 0 };
      }
    }

    // 3. Interior 7x7 grid lines
    const lineVerts = [];
    const half = this.size / 2;
    for (let i = 1; i < this.size; i++) {
      const offset = -half + i;
      // Vertical line
      lineVerts.push(offset, -half, 0.025, offset, half, 0.025);
      // Horizontal line
      lineVerts.push(-half, offset, 0.025, half, offset, 0.025);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3));
    const gridMat = new THREE.LineBasicMaterial({
      color: 0xb0b5bc,
      transparent: true,
      opacity: 0.9
    });
    this.gridLines = new THREE.LineSegments(gridGeo, gridMat);
    this.boardGroup.add(this.gridLines);

    // 4. Outer rounded board border stroke
    const borderPoints = bgShape.getPoints(32);
    const borderGeo = new THREE.BufferGeometry().setFromPoints(
      borderPoints.map((p) => new THREE.Vector3(p.x, p.y, 0.03))
    );
    const borderMat = new THREE.LineBasicMaterial({
      color: 0x8f949b,
      transparent: true,
      opacity: 0.95
    });
    this.borderLine = new THREE.LineLoop(borderGeo, borderMat);
    this.boardGroup.add(this.borderLine);
  }

  loadLevel(level) {
    this.clearConfetti();
    this.gridTargetOpacity = 1;
    this.gridCurrentOpacity = 1;
    if (this.gridLines) this.gridLines.material.opacity = 0.9;
    if (this.borderLine) this.borderLine.material.opacity = 0.95;

    this.tokenManager.buildForLevel(level.anchors, (r, c) => this.gridToWorld(r, c));
    this.syncState({ path: [], completed: false, errorLocked: false });
  }

  syncState(gameState) {
    const visitedSet = new Set(gameState.path.map(([r, c]) => `${r},${c}`));

    // Update cell mint-green highlight targets (fade out cleanly on completion like Fig 4)
    for (let r = 0; r < this.size; r++) {
      for (let c = 0; c < this.size; c++) {
        const isVisited = visitedSet.has(`${r},${c}`);
        this.cellTiles[r][c].targetOpacity = !gameState.completed && isVisited ? 1 : 0;
      }
    }

    // Hide grid lines & outer border smoothly on completion (1:1 Fig 4 clean look)
    this.gridTargetOpacity = gameState.completed ? 0 : 1;

    // Show breathing green ring on anchor 1 only before player has drawn a line
    this.tokenManager.setStartRingVisible(gameState.path.length <= 1 && !gameState.completed);

    // Rebuild 2.5D rounded gradient pipe
    const worldPoints = gameState.path.map(([r, c]) => this.gridToWorld(r, c));
    this.pipeRenderer.update(worldPoints, this.size * this.size);
  }

  pulseAnchor(num) {
    this.tokenManager.pulseAnchor(num);
  }

  flashHintCells(cells) {
    for (const [r, c] of cells) {
      const pos = this.gridToWorld(r, c);
      const geo = new THREE.RingGeometry(0.14, 0.34, 24);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x34c759,
        transparent: true,
        opacity: 0.85,
        depthWrite: false
      });
      const ring = new THREE.Mesh(geo, mat);
      ring.position.set(pos.x, pos.y, 0.36);
      this.boardGroup.add(ring);
      this.hintPulseMeshes.push({ mesh: ring, life: 0 });
    }
  }

  triggerWinCelebration() {
    this.pipeRenderer.triggerWinShimmer();
    this.spawnConfetti();
  }

  spawnConfetti() {
    this.clearConfetti();
    const palette = [0x65d61e, 0x16a34a, 0x34d399, 0xfacc15, 0x38bdf8];
    for (let i = 0; i < 36; i++) {
      const geo = new THREE.PlaneGeometry(0.14, 0.08);
      const mat = new THREE.MeshBasicMaterial({
        color: palette[i % palette.length],
        transparent: true,
        opacity: 1,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      const angle = (Math.PI * 2 * i) / 36 + (Math.random() - 0.5) * 0.4;
      const speed = 1.8 + Math.random() * 2.4;
      mesh.position.set(
        (Math.random() - 0.5) * 1.4,
        (Math.random() - 0.5) * 1.4,
        0.5
      );
      this.boardGroup.add(mesh);
      this.confetti.push({
        mesh,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 0.8,
        rotSpeed: (Math.random() - 0.5) * 10,
        life: 0,
        maxLife: 1.1 + Math.random() * 0.5
      });
    }
  }

  clearConfetti() {
    for (const p of this.confetti) {
      this.boardGroup.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
    }
    this.confetti = [];
  }

  handleResize() {
    const width = this.container.clientWidth || 420;
    const height = this.container.clientHeight || width;
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
  }

  animate(now) {
    this.rafId = requestAnimationFrame((t) => this.animate(t));
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    // Smoothly interpolate cell highlight opacities
    const fadeSpeed = dt * 10;
    for (let r = 0; r < this.size; r++) {
      for (let c = 0; c < this.size; c++) {
        const cell = this.cellTiles[r][c];
        if (Math.abs(cell.currentOpacity - cell.targetOpacity) > 0.005) {
          cell.currentOpacity += (cell.targetOpacity - cell.currentOpacity) * Math.min(1, fadeSpeed);
          cell.mesh.material.opacity = cell.currentOpacity;
        }
      }
    }

    // Smoothly fade grid lines & border on win
    if (Math.abs(this.gridCurrentOpacity - this.gridTargetOpacity) > 0.005) {
      this.gridCurrentOpacity += (this.gridTargetOpacity - this.gridCurrentOpacity) * Math.min(1, dt * 6);
      if (this.gridLines) this.gridLines.material.opacity = this.gridCurrentOpacity * 0.9;
      if (this.borderLine) this.borderLine.material.opacity = this.gridCurrentOpacity * 0.95;
    }

    // Hint rings
    for (let i = this.hintPulseMeshes.length - 1; i >= 0; i--) {
      const h = this.hintPulseMeshes[i];
      h.life += dt * 2.2;
      const scale = 0.7 + h.life * 0.7;
      h.mesh.scale.set(scale, scale, 1);
      h.mesh.material.opacity = Math.max(0, 0.85 * (1 - h.life));
      if (h.life >= 1) {
        this.boardGroup.remove(h.mesh);
        h.mesh.geometry.dispose();
        h.mesh.material.dispose();
        this.hintPulseMeshes.splice(i, 1);
      }
    }

    // Confetti particles
    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const p = this.confetti[i];
      p.life += dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.vy -= 4.2 * dt;
      p.mesh.rotation.z += p.rotSpeed * dt;
      p.mesh.material.opacity = Math.max(0, 1 - p.life / p.maxLife);
      if (p.life >= p.maxLife) {
        this.boardGroup.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.confetti.splice(i, 1);
      }
    }

    this.pipeRenderer.tick(dt);
    this.tokenManager.tick(dt);

    this.renderer.render(this.scene, this.camera);
  }
}
