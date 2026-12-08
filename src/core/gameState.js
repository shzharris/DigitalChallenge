import { TOTAL_CELLS } from './generator.js';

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
    this.path = []; // Array of [r, c]. Empty means idle before touching 1
    this.history = []; // Stack of path snapshots (each stroke pushes previous state)
    this.strokeStartSnapshot = null;
    this.isDrawing = false;

    this.errorLocked = false;
    this.errorMessage = '';
    this.completed = false;
    this.hintCount = 0;
    this.lastHitAnchor = null;
  }

  getAnchorAt(r, c) {
    if (r < 0 || r >= this.size || c < 0 || c >= this.size) return 0;
    return this.anchorGrid[r][c];
  }

  isInPath(r, c) {
    return this.path.some(([pr, pc]) => pr === r && pc === c);
  }

  getHead() {
    return this.path.length > 0 ? this.path[this.path.length - 1] : null;
  }

  clonePath(p = this.path) {
    return p.map(([r, c]) => [r, c]);
  }

  /**
   * Called on pointerdown on a grid cell.
   * Returns { started: boolean, changed: boolean }
   */
  beginStroke(r, c) {
    if (this.completed || this.errorLocked) {
      return { started: false, changed: false };
    }

    // Idle state: start at anchor 1, OR clicking a cell adjacent to 1 auto-starts from 1 -> (r, c)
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

    // Click/press on an orthogonal neighbor of head -> advance immediately & keep drawing
    const dist = Math.abs(head[0] - r) + Math.abs(head[1] - c);
    if (dist === 1) {
      this.strokeStartSnapshot = this.clonePath();
      this.isDrawing = true;
      const changed = this.stepTo(r, c);
      return { started: true, changed };
    }

    // Clicking on the previous cell (backtrack 1 step)
    if (this.path.length >= 2) {
      const prev = this.path[this.path.length - 2];
      if (prev[0] === r && prev[1] === c) {
        this.strokeStartSnapshot = this.clonePath();
        this.isDrawing = true;
        this.path.pop();
        return { started: true, changed: true };
      }
    }

    return { started: false, changed: false };
  }

  /**
   * Called on pointermove while isDrawing === true.
   * Supports smooth orthogonal stepping, L-corner interpolation for fast swipes, and backtracking.
   */
  dragTo(r, c) {
    if (!this.isDrawing || this.completed || this.errorLocked) return false;
    const head = this.getHead();
    if (!head || (head[0] === r && head[1] === c)) return false;

    const dist = Math.abs(head[0] - r) + Math.abs(head[1] - c);
    if (dist === 1) {
      return this.stepTo(r, c);
    }

    // Fast diagonal swipe interpolation (Manhattan distance 2 on a 2x2 corner)
    if (dist === 2 && head[0] !== r && head[1] !== c) {
      const bridgeA = [head[0], c];
      const bridgeB = [r, head[1]];
      const validA = !this.isInPath(bridgeA[0], bridgeA[1]);
      const validB = !this.isInPath(bridgeB[0], bridgeB[1]);
      if (validA && !validB) {
        const s1 = this.stepTo(bridgeA[0], bridgeA[1]);
        const s2 = this.stepTo(r, c);
        return s1 || s2;
      }
      if (validB && !validA) {
        const s1 = this.stepTo(bridgeB[0], bridgeB[1]);
        const s2 = this.stepTo(r, c);
        return s1 || s2;
      }
      if (validA && validB) {
        // Prefer bridge that doesn't step on a wrong anchor
        const nextExpected = this.getNextExpectedAnchor();
        const aAnchor = this.getAnchorAt(bridgeA[0], bridgeA[1]);
        const bAnchor = this.getAnchorAt(bridgeB[0], bridgeB[1]);
        const aBad = aAnchor !== 0 && aAnchor !== nextExpected;
        const bBad = bAnchor !== 0 && bAnchor !== nextExpected;
        const chosen = aBad && !bBad ? bridgeB : bridgeA;
        const s1 = this.stepTo(chosen[0], chosen[1]);
        const s2 = this.stepTo(r, c);
        return s1 || s2;
      }
    }

    return false;
  }

  stepTo(r, c) {
    if (this.completed) return false;

    // Backtrack if moving onto the previous cell
    if (this.path.length >= 2) {
      const prev = this.path[this.path.length - 2];
      if (prev[0] === r && prev[1] === c) {
        this.path.pop();
        return true;
      }
    }

    // Prevent self-intersection
    if (this.isInPath(r, c)) return false;

    this.path.push([r, c]);

    // Track anchor hit for bounce feedback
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

  /**
   * Validates the current path for rule violations.
   * Returns { valid: boolean, errorMessage: string, firstInvalidIndex: number }
   */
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

    // Reached the final number N without filling all 49 cells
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

  /**
   * Called on pointerup (pause).
   * Records stroke history and runs pause validation (Fig 2 error lock).
   */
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
      // If user only clicked cell 1 and released without dragging further, keep [1] selected without spamming history
      if (!(this.strokeStartSnapshot.length === 0 && this.path.length === 1)) {
        this.history.push(this.strokeStartSnapshot);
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

  /**
   * Undo action:
   * - If errorLocked: rolls back to the last valid prefix before the violation (or previous snapshot) and unlocks.
   * - Otherwise: pops last stroke snapshot from history.
   */
  undo() {
    if (!this.canUndo()) return false;

    if (this.errorLocked) {
      // Restore previous stroke if it was valid; otherwise trim right before the first invalid cell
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
   * Aligns current path to the unique solution prefix (trimming any diverged tail)
   * and extends forward toward the next anchor (up to 5 steps per click).
   */
  applyHint() {
    if (this.completed) return null;

    const sol = this.level.solution;
    const prevSnapshot = this.clonePath();

    // Find longest matching prefix with the unique solution
    let matchLen = 0;
    while (
      matchLen < this.path.length &&
      matchLen < sol.length &&
      this.path[matchLen][0] === sol[matchLen][0] &&
      this.path[matchLen][1] === sol[matchLen][1]
    ) {
      matchLen++;
    }

    // Clear error state if present
    this.errorLocked = false;
    this.errorMessage = '';

    // Determine target index: extend at least 1 cell, up to next anchor or max 5 new cells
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

    const highlightedCells = this.path.slice(Math.max(matchLen, 0));
    this.checkInstantCompletion();
    return {
      trimmed: matchLen < prevSnapshot.length,
      highlightedCells,
      completed: this.completed
    };
  }
}
