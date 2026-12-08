import './style.css';
import { LEVELS } from './core/levels.js';
import { GameState } from './core/gameState.js';
import { BoardScene } from './render/boardScene.js';

const levelTabsEl = document.getElementById('levelTabs');
const levelTitleEl = document.getElementById('levelTitle');
const progressBadgeEl = document.getElementById('progressBadge');
const timerDisplayEl = document.getElementById('timerDisplay');
const resetBtn = document.getElementById('resetBtn');
const boardHost = document.getElementById('boardHost');
const undoBtn = document.getElementById('undoBtn');
const hintBtn = document.getElementById('hintBtn');
const errorBanner = document.getElementById('errorBanner');
const errorText = document.getElementById('errorText');
const winBanner = document.getElementById('winBanner');
const winTitle = document.getElementById('winTitle');
const winStats = document.getElementById('winStats');
const nextLevelBtn = document.getElementById('nextLevelBtn');
const howtoCard = document.getElementById('howtoCard');
const howtoToggle = document.getElementById('howtoToggle');

let currentLevelIndex = 0;
const clearedLevels = new Set();
const gameState = new GameState(LEVELS[currentLevelIndex]);
const boardScene = new BoardScene(boardHost);

let elapsedSec = 0;
let timerHandle = null;
let timerStarted = false;

function formatTime(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function startTimerIfNeeded() {
  if (timerStarted || gameState.completed) return;
  timerStarted = true;
  timerHandle = setInterval(() => {
    elapsedSec++;
    timerDisplayEl.textContent = formatTime(elapsedSec);
  }, 1000);
}

function stopTimer() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

function resetTimer() {
  stopTimer();
  elapsedSec = 0;
  timerStarted = false;
  timerDisplayEl.textContent = '00:00';
}

function renderLevelTabs() {
  levelTabsEl.innerHTML = '';
  LEVELS.forEach((lv, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-tab';
    if (idx === currentLevelIndex) btn.classList.add('active');
    if (clearedLevels.has(lv.id)) btn.classList.add('cleared');
    btn.textContent = clearedLevels.has(lv.id) ? `第 ${lv.id} 关 ✓` : `第 ${lv.id} 关`;
    btn.addEventListener('click', () => loadLevel(idx));
    levelTabsEl.appendChild(btn);
  });
}

function syncUI() {
  const lv = gameState.level;
  levelTitleEl.textContent = `第 ${lv.id} 关 · ${lv.name}（1~${lv.maxNum}）`;
  progressBadgeEl.textContent = `已填充 ${gameState.path.length} / 49`;

  undoBtn.disabled = !gameState.canUndo();
  hintBtn.disabled = gameState.completed;

  if (gameState.errorLocked) {
    errorText.textContent = gameState.errorMessage;
    errorBanner.classList.remove('hidden');
    undoBtn.classList.add('undo-alert');
    boardHost.classList.add('locked');
  } else {
    errorBanner.classList.add('hidden');
    undoBtn.classList.remove('undo-alert');
    boardHost.classList.remove('locked');
  }

  if (gameState.completed) {
    stopTimer();
    clearedLevels.add(lv.id);
    renderLevelTabs();

    const isLast = currentLevelIndex === LEVELS.length - 1;
    winTitle.textContent = isLast ? '全部三关完美通关！' : `第 ${lv.id} 关完成！`;
    winStats.textContent = `用时 ${formatTime(elapsedSec)} · 完美填满 49 格`;
    nextLevelBtn.textContent = isLast ? '再玩一遍' : '下一关';
    winBanner.classList.remove('hidden');
  } else {
    winBanner.classList.add('hidden');
  }

  boardScene.syncState(gameState);
}

function loadLevel(idx) {
  currentLevelIndex = idx;
  gameState.loadLevel(LEVELS[idx]);
  resetTimer();
  boardScene.loadLevel(LEVELS[idx]);
  renderLevelTabs();
  syncUI();
}

function handleWinTransition(wasCompleted) {
  if (!wasCompleted && gameState.completed) {
    boardScene.triggerWinCelebration();
  }
}

// Pointer Interactions (unified Mouse + Touch)
let activePointerId = null;

boardHost.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  const cell = boardScene.clientToGrid(e.clientX, e.clientY);
  if (!cell) return;

  const wasCompleted = gameState.completed;
  const prevHit = gameState.lastHitAnchor;
  const res = gameState.beginStroke(cell[0], cell[1]);
  if (res.started) {
    activePointerId = e.pointerId;
    boardHost.setPointerCapture(e.pointerId);
    startTimerIfNeeded();
    if (res.changed) {
      if (gameState.lastHitAnchor && gameState.lastHitAnchor !== prevHit) {
        boardScene.pulseAnchor(gameState.lastHitAnchor);
      }
      handleWinTransition(wasCompleted);
      syncUI();
    }
  }
});

boardHost.addEventListener('pointermove', (e) => {
  if (!gameState.isDrawing || e.pointerId !== activePointerId) return;
  const cell = boardScene.clientToGrid(e.clientX, e.clientY);
  if (!cell) return;

  const wasCompleted = gameState.completed;
  const prevHit = gameState.lastHitAnchor;
  const changed = gameState.dragTo(cell[0], cell[1]);
  if (changed) {
    if (gameState.lastHitAnchor && gameState.lastHitAnchor !== prevHit) {
      boardScene.pulseAnchor(gameState.lastHitAnchor);
    }
    handleWinTransition(wasCompleted);
    syncUI();
  }
});

function finishPointer(e) {
  if (e.pointerId !== activePointerId) return;
  if (boardHost.hasPointerCapture(e.pointerId)) {
    boardHost.releasePointerCapture(e.pointerId);
  }
  activePointerId = null;

  const wasCompleted = gameState.completed;
  gameState.endStroke();
  handleWinTransition(wasCompleted);
  syncUI();
}

boardHost.addEventListener('pointerup', finishPointer);
boardHost.addEventListener('pointercancel', finishPointer);

// Buttons
undoBtn.addEventListener('click', () => {
  if (gameState.undo()) {
    syncUI();
  }
});

hintBtn.addEventListener('click', () => {
  startTimerIfNeeded();
  const wasCompleted = gameState.completed;
  const hintResult = gameState.applyHint();
  if (hintResult) {
    if (hintResult.highlightedCells.length > 0) {
      boardScene.flashHintCells(hintResult.highlightedCells);
    }
    handleWinTransition(wasCompleted);
    syncUI();
  }
});

resetBtn.addEventListener('click', () => {
  loadLevel(currentLevelIndex);
});

nextLevelBtn.addEventListener('click', () => {
  const nextIdx = (currentLevelIndex + 1) % LEVELS.length;
  loadLevel(nextIdx);
});

howtoToggle.addEventListener('click', () => {
  const collapsed = howtoCard.classList.toggle('collapsed');
  howtoToggle.setAttribute('aria-expanded', String(!collapsed));
});

// Initialize Level 1
loadLevel(0);
