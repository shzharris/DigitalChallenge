import { TOTAL_CELLS } from './generator.js';

export const MAX_HINTS_PER_LEVEL = 3;

export class GameState {
  constructor(level) {
    this.loadLevel(level);
  }

  loadLevel(level) {
    this.level = level;
    this.size = level.size;
    this.maxNum = level.maxNum;
    this.anchorGrid = Array.from({ length: this.size }, () => Array(this.size).fill(0));
    for (const [numStr, [r, c]] of Object.entries(level.anchors)) {
      this.anchorGrid[r][c] = Number(numStr);
    }

    this.startCell = level.anchors[1];
    this.path = [];
    this.history = [];
    this.strokeStartSnapshot = null;
    this.isDrawing = false;

    this.errorLocked = false;
    this.errorMessage = '';
    this.completed = false;

    this.hintCount = 0;
    this.maxHints = MAX_HINTS_PER_LEVEL;
    this.hintLockedUntilMove = false;
    this.lastHitAnchor = null;
  }

  getAnchorAt(r, c) {
    if (r < 0 || r >= this.size || c < 0 || c >= this.size) return 0;
    return this.anchorGrid[r][c];
  }

  findInPath(r, c) {
    for (let i = 0; i < this.path.length; i++) {
      if (this.path[i][0] === r && this.path[i][1] === c) return i;
    }
    return -1;
  }

  isInPath(r, c) {
    return this.findInPath(r, c) !== -1;
  }

  getHead() {
    return this.path.length > 0 ? this.path[this.path.length - 1] : null;
  }

  clonePath(p = this.path) {
    return p.map(([r, c]) => [r, c]);
  }

  getHintsRemaining() {
    return Math.max(0, this.maxHints - this.hintCount);
  }

  canUseHint() {
    return !this.completed && this.getHintsRemaining() > 0 && !this.hintLockedUntilMove;
  }

  /**
   * Called on pointerdown on a grid cell.
   * Also supports pressing anywhere on an already-drawn path cell to trim/resume smoothly from there.
   */
  beginStroke(r, c) {
    if (this.completed || this.errorLocked) {
      return { started: false, changed: false };
    }

    if (this.path.length === 0) {
      const [sr, sc] = this.startCell;
      if (r === sr && c === sc) {
        this.strokeStartSnapshot = [];
        this.path = [[sr, sc]];
        this.isDrawing = true;
        this.lastHitAnchor = 1;
        return { started: true, changed: true };
      }
      const dist = Math.abs(r - sr) + Math.abs(c - sc);
      if (dist === 1) {
        this.strokeStartSnapshot = [];
        this.path = [[sr, sc], [r, c]];
        this.isDrawing = true;
        this.hintLockedUntilMove = false;
        this.checkInstantCompletion();
        return { started: true, changed: true };
      }
      return { started: false, changed: false };
    }

    const head = this.getHead();
    // Resume dragging from current head
    if (head[0] === r && head[1] === c) {
      this.strokeStartSnapshot = this.clonePath();
      this.isDrawing = true;
      return { started: true, changed: false };
    }

    // Press on an orthogonal neighbor of head -> advance immediately & keep drawing
    const dist = Math.abs(head[0] - r) + Math.abs(head[1] - c);
    if (dist === 1 && !this.isInPath(r, c)) {
      this.strokeStartSnapshot = this.clonePath();
      this.isDrawing = true;
      const changed = this.stepTo(r, c);
      if (changed) this.hintLockedUntilMove = false;
      return { started: true, changed };
    }

    // Press on an earlier cell in the existing path -> rewind to that cell and keep dragging smoothly
    const existingIdx = this.findInPath(r, c);
    if (existingIdx !== -1 && existingIdx < this.path.length - 1) {
      this.strokeStartSnapshot = this.clonePath();
      this.path = this.path.slice(0, existingIdx + 1);
      this.isDrawing = true;
      this.hintLockedUntilMove = false;
      return { started: true, changed: true };
    }

    return { started: false, changed: false };
  }

  /**
   * Robust multi-cell continuous dragging:
   * - If pointer pulls back onto any recent cell in the path, smoothly rewinds to it.
   * - If pointer moves fast across multiple cells (straight or diagonal), walks step-by-step
   *   so the pipe NEVER breaks or drops during fast mouse/touch swipes.
   */
  dragTo(r, c) {
    if (!this.isDrawing || this.completed || this.errorLocked) return false;
    const head = this.getHead();
    if (!head || (head[0] === r && head[1] === c)) return false;

    // 1. Fast backtrack onto an existing cell near the tail of the path
    const idxInPath = this.findInPath(r, c);
    if (idxInPath !== -1 && idxInPath < this.path.length - 1) {
      // Allow smooth rewind up to 6 cells back in one fast flick (avoids accidental teleport across loops)
      if (this.path.length - 1 - idxInPath <= 6) {
        this.path = this.path.slice(0, idxInPath + 1);
        this.hintLockedUntilMove = false;
        return true;
      }
      return false;
    }

    // 2. Greedy orthogonal stepping from head toward (r, c)
    let anyChanged = false;
    let guard = 0;
    const maxSteps = 12;

    while (guard < maxSteps && !this.completed) {
      guard++;
      const cur = this.getHead();
      if (cur[0] === r && cur[1] === c) break;

      const dr = r - cur[0];
      const dc = c - cur[1];
      const stepR = dr === 0 ? 0 : dr > 0 ? 1 : -1;
      const stepC = dc === 0 ? 0 : dc > 0 ? 1 : -1;

      const candidates = [];
      if (Math.abs(dr) >= Math.abs(dc)) {
        if (stepR !== 0) candidates.push([cur[0] + stepR, cur[1]]);
        if (stepC !== 0) candidates.push([cur[0], cur[1] + stepC]);
      } else {
        if (stepC !== 0) candidates.push([cur[0], cur[1] + stepC]);
        if (stepR !== 0) candidates.push([cur[0] + stepR, cur[1]]);
      }

      // Filter to unvisited cells; if both L-corner bridges are open, prefer one without wrong-order anchor
      const openCandidates = candidates.filter(([nr, nc]) => !this.isInPath(nr, nc));
      if (openCandidates.length === 0) break;

      let chosen = openCandidates[0];
      if (openCandidates.length === 2) {
        const nextExpected = this.getNextExpectedAnchor();
        const a0 = this.getAnchorAt(openCandidates[0][0], openCandidates[0][1]);
        const a1 = this.getAnchorAt(openCandidates[1][0], openCandidates[1][1]);
        const bad0 = a0 !== 0 && a0 !== nextExpected;
        const bad1 = a1 !== 0 && a1 !== nextExpected;
        if (bad0 && !bad1) {
          chosen = openCandidates[1];
        }
      }

      if (this.stepTo(chosen[0], chosen[1])) {
        anyChanged = true;
        this.hintLockedUntilMove = false;
      } else {
        break;
      }
    }

    return anyChanged;
  }

  stepTo(r, c) {
    if (this.completed) return false;

    if (this.path.length >= 2) {
      const prev = this.path[this.path.length - 2];
      if (prev[0] === r && prev[1] === c) {
        this.path.pop();
        return true;
      }
    }

    if (this.isInPath(r, c)) return false;

    this.path.push([r, c]);

    const anchor = this.getAnchorAt(r, c);
    if (anchor > 0) {
      this.lastHitAnchor = anchor;
    }

    this.checkInstantCompletion();
    return true;
  }

  getNextExpectedAnchor() {
    let expected = 1;
    for (const [r, c] of this.path) {
      const a = this.getAnchorAt(r, c);
      if (a === expected) expected++;
    }
    return expected;
  }

  validatePath() {
    let expected = 1;
    for (let i = 0; i < this.path.length; i++) {
      const [r, c] = this.path[i];
      const a = this.getAnchorAt(r, c);
      if (a !== 0) {
        if (a !== expected) {
          return {
            valid: false,
            errorMessage: '抱歉！请按照数字顺序进行。',
            firstInvalidIndex: i
          };
        }
        expected++;
      }
    }

    if (expected === this.maxNum + 1 && this.path.length < TOTAL_CELLS) {
      return {
        valid: false,
        errorMessage: '抱歉！请先填充所有空白单元格。',
        firstInvalidIndex: this.path.length - 1
      };
    }

    return { valid: true, errorMessage: '', firstInvalidIndex: -1 };
  }

  checkInstantCompletion() {
    if (this.path.length === TOTAL_CELLS) {
      const res = this.validatePath();
      if (res.valid) {
        this.completed = true;
        this.isDrawing = false;
        this.errorLocked = false;
        this.errorMessage = '';
        return true;
      }
    }
    return false;
  }

  endStroke() {
    if (!this.isDrawing) return { validated: false };
    this.isDrawing = false;

    const changed =
      this.strokeStartSnapshot !== null &&
      (this.strokeStartSnapshot.length !== this.path.length ||
        this.strokeStartSnapshot.some(
          ([r, c], i) => !this.path[i] || this.path[i][0] !== r || this.path[i][1] !== c
        ));

    if (changed) {
      if (!(this.strokeStartSnapshot.length === 0 && this.path.length === 1)) {
        this.history.push(this.strokeStartSnapshot);
        // Player performed a real manual move -> unlock next hint if remaining
        this.hintLockedUntilMove = false;
      }
    }
    this.strokeStartSnapshot = null;

    if (this.completed) {
      return { validated: true, completed: true };
    }

    const res = this.validatePath();
    if (!res.valid) {
      this.errorLocked = true;
      this.errorMessage = res.errorMessage;
      return { validated: true, error: true, errorMessage: res.errorMessage };
    }

    this.errorLocked = false;
    this.errorMessage = '';
    return { validated: true, error: false };
  }

  canUndo() {
    if (this.completed) return false;
    return this.errorLocked || this.history.length > 0 || this.path.length > 1;
  }

  undo() {
    if (!this.canUndo()) return false;

    if (this.errorLocked) {
      while (this.history.length > 0) {
        const snap = this.history.pop();
        this.path = snap;
        if (this.validatePath().valid) {
          this.errorLocked = false;
          this.errorMessage = '';
          return true;
        }
      }
      const res = this.validatePath();
      if (!res.valid && res.firstInvalidIndex > 0) {
        this.path = this.path.slice(0, res.firstInvalidIndex);
      } else {
        this.path = [];
      }
      this.errorLocked = false;
      this.errorMessage = '';
      return true;
    }

    if (this.history.length > 0) {
      this.path = this.history.pop();
    } else if (this.path.length > 1) {
      this.path.pop();
    }

    if (this.path.length <= 1) {
      this.path = [];
    }
    return true;
  }

  /**
   * Hint action:
   * - Max 3 hints per level.
   * - After using a hint, locks until the player makes at least one manual move.
   */
  applyHint() {
    if (!this.canUseHint()) return null;

    const sol = this.level.solution;
    const prevSnapshot = this.clonePath();

    let matchLen = 0;
    while (
      matchLen < this.path.length &&
      matchLen < sol.length &&
      this.path[matchLen][0] === sol[matchLen][0] &&
      this.path[matchLen][1] === sol[matchLen][1]
    ) {
      matchLen++;
    }

    this.errorLocked = false;
    this.errorMessage = '';

    let targetLen = Math.max(matchLen, 1);
    let added = 0;
    while (targetLen < sol.length && added < 5) {
      targetLen++;
      added++;
      const [r, c] = sol[targetLen - 1];
      if (this.getAnchorAt(r, c) > 1) {
        break;
      }
    }

    this.history.push(prevSnapshot);
    this.path = sol.slice(0, targetLen).map(([r, c]) => [r, c]);
    this.hintCount++;
    this.hintLockedUntilMove = true;

    const highlightedCells = this.path.slice(Math.max(matchLen, 0));
    this.checkInstantCompletion();
    return {
      trimmed: matchLen < prevSnapshot.length,
      highlightedCells,
      completed: this.completed,
      hintsRemaining: this.getHintsRemaining()
    };
  }
}
