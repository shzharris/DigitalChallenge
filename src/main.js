import './style.css';
import { LEVELS } from './core/levels.js';
import { GameState } from './core/gameState.js';
import { SoundManager } from './core/soundManager.js';
import { BoardScene } from './render/boardScene.js';
import { CelebrationFX } from './render/celebrationFx.js';

const levelTabsEl = document.getElementById('levelTabs');
const levelTitleEl = document.getElementById('levelTitle');
const progressBadgeEl = document.getElementById('progressBadge');
const timerDisplayEl = document.getElementById('timerDisplay');
const soundBtn = document.getElementById('soundBtn');
const soundOnIcon = soundBtn.querySelector('.sound-on-icon');
const soundOffIcon = soundBtn.querySelector('.sound-off-icon');
const resetBtn = document.getElementById('resetBtn');
const boardHost = document.getElementById('boardHost');
const undoBtn = document.getElementById('undoBtn');
const hintBtn = document.getElementById('hintBtn');
const errorBanner = document.getElementById('errorBanner');
const errorText = document.getElementById('errorText');
const winBanner = document.getElementById('winBanner');
const winTitle = document.getElementById('winTitle');
const winStats = document.getElementById('winStats');
const reopenVictoryBtn = document.getElementById('reopenVictoryBtn');

const howtoCard = document.getElementById('howtoCard');
const howtoToggle = document.getElementById('howtoToggle');

const demoTriggerBtn = document.getElementById('demoTriggerBtn');
const demoModal = document.getElementById('demoModal');
const demoVideo = document.getElementById('demoVideo');
const demoCloseIcon = document.getElementById('demoCloseIcon');
const demoCloseBtn = document.getElementById('demoCloseBtn');

const victoryModal = document.getElementById('victoryModal');
const victoryCloseIcon = document.getElementById('victoryCloseIcon');
const victoryModalTitle = document.getElementById('victoryModalTitle');
const victoryModalSubtitle = document.getElementById('victoryModalSubtitle');
const victorySummaryBox = document.getElementById('victorySummaryBox');
const summaryList = document.getElementById('summaryList');
const summaryTotalTime = document.getElementById('summaryTotalTime');
const victoryPrimaryBtn = document.getElementById('victoryPrimaryBtn');
const victorySecondaryBtn = document.getElementById('victorySecondaryBtn');

let currentLevelIndex = 0;
const levelClearTimes = new Map(); // levelId -> seconds
const gameState = new GameState(LEVELS[currentLevelIndex]);
const boardScene = new BoardScene(boardHost);
const sound = new SoundManager();
const celebrationFx = new CelebrationFX();

let elapsedSec = 0;
let timerHandle = null;
let timerStarted = false;
let victoryModalTimer = null;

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
    if (levelClearTimes.has(lv.id)) btn.classList.add('cleared');
    btn.textContent = levelClearTimes.has(lv.id) ? `第 ${lv.id} 关 ✓` : `第 ${lv.id} 关`;
    btn.addEventListener('click', () => {
      sound.unlock();
      loadLevel(idx);
    });
    levelTabsEl.appendChild(btn);
  });
}

function findNextUnclearedIndex() {
  for (let i = 1; i <= LEVELS.length; i++) {
    const idx = (currentLevelIndex + i) % LEVELS.length;
    if (!levelClearTimes.has(LEVELS[idx].id)) {
      return idx;
    }
  }
  return (currentLevelIndex + 1) % LEVELS.length;
}

function renderSummaryRows() {
  summaryList.innerHTML = '';
  let totalSec = 0;
  for (const lv of LEVELS) {
    const t = levelClearTimes.get(lv.id) ?? 0;
    totalSec += t;
    const row = document.createElement('div');
    row.className = 'summary-row';
    row.innerHTML = `<span>第 ${lv.id} 关 · ${lv.name}</span><span class="summary-row-time">${formatTime(t)}</span>`;
    summaryList.appendChild(row);
  }
  summaryTotalTime.textContent = formatTime(totalSec);
}

function openVictoryModal() {
  const lv = gameState.level;
  const allCleared = levelClearTimes.size === LEVELS.length;

  if (allCleared) {
    victoryModalTitle.textContent = '全部三关完美通关！';
    victoryModalSubtitle.textContent = '太棒了！你已攻克全部 7×7 谜题';
    renderSummaryRows();
    victorySummaryBox.classList.remove('hidden');
    victoryPrimaryBtn.textContent = '重新挑战全部关卡';
    victoryPrimaryBtn.dataset.action = 'restartAll';
  } else {
    const nextIdx = findNextUnclearedIndex();
    const clearSec = levelClearTimes.get(lv.id) ?? elapsedSec;
    victoryModalTitle.textContent = `第 ${lv.id} 关完美通关！`;
    victoryModalSubtitle.textContent = `本关用时 ${formatTime(clearSec)} · 完美填满 49 格`;
    victorySummaryBox.classList.add('hidden');
    victoryPrimaryBtn.textContent = `进入第 ${LEVELS[nextIdx].id} 关`;
    victoryPrimaryBtn.dataset.action = 'nextLevel';
  }

  victoryModal.classList.remove('hidden');
}

function closeVictoryModal() {
  victoryModal.classList.add('hidden');
}

function syncUI() {
  const lv = gameState.level;
  levelTitleEl.textContent = `第 ${lv.id} 关 · ${lv.name}（1~${lv.maxNum}）`;
  progressBadgeEl.textContent = `已填充 ${gameState.path.length} / 49`;

  undoBtn.disabled = !gameState.canUndo();

  const hintsLeft = gameState.getHintsRemaining();
  hintBtn.disabled = !gameState.canUseHint();
  if (gameState.completed) {
    hintBtn.textContent = `提示 (${hintsLeft})`;
  } else if (hintsLeft === 0) {
    hintBtn.textContent = '提示已用完 (0/3)';
  } else if (gameState.hintLockedUntilMove) {
    hintBtn.textContent = `请先操作一步 (${hintsLeft})`;
  } else {
    hintBtn.textContent = `提示 (${hintsLeft})`;
  }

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
    const allCleared = levelClearTimes.size === LEVELS.length;
    const clearSec = levelClearTimes.get(lv.id) ?? elapsedSec;
    winTitle.textContent = allCleared ? '全部三关已通关！' : `第 ${lv.id} 关已完成！`;
    winStats.textContent = `本关用时 ${formatTime(clearSec)} · 完美填满 49 格`;
    reopenVictoryBtn.textContent = allCleared ? '查看总战绩' : '下一关';
    winBanner.classList.remove('hidden');
  } else {
    winBanner.classList.add('hidden');
  }

  boardScene.syncState(gameState);
}

function loadLevel(idx) {
  if (victoryModalTimer) {
    clearTimeout(victoryModalTimer);
    victoryModalTimer = null;
  }
  closeVictoryModal();
  currentLevelIndex = idx;
  gameState.loadLevel(LEVELS[idx]);
  resetTimer();
  boardScene.loadLevel(LEVELS[idx]);
  renderLevelTabs();
  syncUI();
}

function handleWinTransition(wasCompleted) {
  if (!wasCompleted && gameState.completed) {
    stopTimer();
    levelClearTimes.set(gameState.level.id, elapsedSec);
    renderLevelTabs();
    boardScene.setPointerPull(0, 0, false);
    boardScene.triggerWinCelebration();

    const allCleared = levelClearTimes.size === LEVELS.length;
    sound.playVictory(allCleared);
    celebrationFx.launch(allCleared);

    // Let the player enjoy the shimmering finished pipe & fireworks for 420ms, then pop the festive modal
    victoryModalTimer = setTimeout(() => {
      victoryModalTimer = null;
      openVictoryModal();
    }, 420);
  }
}

function canStepFromHead(dRow, dCol) {
  const head = gameState.getHead();
  if (!head) return false;
  const nr = head[0] + dRow;
  const nc = head[1] + dCol;
  if (nr < 0 || nr >= gameState.size || nc < 0 || nc >= gameState.size) return false;
  return !gameState.isInPath(nr, nc);
}

function playStepAudio(prevLen) {
  const currLen = gameState.path.length;
  if (currLen === prevLen) return;
  if (currLen < prevLen) {
    sound.playBacktrack();
    return;
  }
  const head = gameState.getHead();
  const anchor = head ? gameState.getAnchorAt(head[0], head[1]) : 0;
  if (anchor > 0) {
    sound.playAnchorHit(anchor, gameState.maxNum);
  } else {
    sound.playStep(currLen);
  }
}

// Pointer Interactions (unified Mouse + Touch with clamped continuous tracking)
let activePointerId = null;

boardHost.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  sound.unlock();
  const cell = boardScene.clientToGrid(e.clientX, e.clientY, false);
  if (!cell) return;

  const wasCompleted = gameState.completed;
  const prevLen = gameState.path.length;
  const prevHit = gameState.lastHitAnchor;
  const res = gameState.beginStroke(cell[0], cell[1]);
  if (res.started) {
    activePointerId = e.pointerId;
    boardHost.setPointerCapture(e.pointerId);
    startTimerIfNeeded();
    boardScene.setPointerPull(e.clientX, e.clientY, !gameState.completed, canStepFromHead);
    if (res.changed) {
      if (gameState.lastHitAnchor && gameState.lastHitAnchor !== prevHit) {
        boardScene.pulseAnchor(gameState.lastHitAnchor);
      }
      if (!gameState.completed) {
        playStepAudio(prevLen);
      }
      handleWinTransition(wasCompleted);
      syncUI();
    }
  }
});

boardHost.addEventListener('pointermove', (e) => {
  if (!gameState.isDrawing || e.pointerId !== activePointerId) return;

  const cell = boardScene.clientToGrid(e.clientX, e.clientY, true);
  if (cell) {
    const wasCompleted = gameState.completed;
    const prevLen = gameState.path.length;
    const prevHit = gameState.lastHitAnchor;
    const changed = gameState.dragTo(cell[0], cell[1]);
    if (changed) {
      if (gameState.lastHitAnchor && gameState.lastHitAnchor !== prevHit) {
        boardScene.pulseAnchor(gameState.lastHitAnchor);
      }
      if (!gameState.completed) {
        playStepAudio(prevLen);
      }
      handleWinTransition(wasCompleted);
      syncUI();
    }
  }

  boardScene.setPointerPull(e.clientX, e.clientY, !gameState.completed, canStepFromHead);
});

function finishPointer(e) {
  if (e.pointerId !== activePointerId) return;
  if (boardHost.hasPointerCapture(e.pointerId)) {
    boardHost.releasePointerCapture(e.pointerId);
  }
  activePointerId = null;
  boardScene.setPointerPull(0, 0, false);

  const wasCompleted = gameState.completed;
  const endRes = gameState.endStroke();
  if (endRes.error) {
    sound.playError();
  }
  handleWinTransition(wasCompleted);
  syncUI();
}

boardHost.addEventListener('pointerup', finishPointer);
boardHost.addEventListener('pointercancel', finishPointer);

// Sound Toggle Button
soundBtn.addEventListener('click', () => {
  const isMuted = sound.toggleMute();
  soundBtn.classList.toggle('muted', isMuted);
  soundBtn.setAttribute('aria-pressed', String(!isMuted));
  soundOnIcon.classList.toggle('hidden', isMuted);
  soundOffIcon.classList.toggle('hidden', !isMuted);
});

// Action Buttons
undoBtn.addEventListener('click', () => {
  sound.unlock();
  if (gameState.undo()) {
    sound.playUndo();
    syncUI();
  }
});

hintBtn.addEventListener('click', () => {
  sound.unlock();
  startTimerIfNeeded();
  const wasCompleted = gameState.completed;
  const hintResult = gameState.applyHint();
  if (hintResult) {
    if (!gameState.completed) {
      sound.playHint();
    }
    if (hintResult.highlightedCells.length > 0) {
      boardScene.flashHintCells(hintResult.highlightedCells);
    }
    handleWinTransition(wasCompleted);
    syncUI();
  }
});

resetBtn.addEventListener('click', () => {
  sound.unlock();
  loadLevel(currentLevelIndex);
});

reopenVictoryBtn.addEventListener('click', () => {
  sound.unlock();
  if (levelClearTimes.size === LEVELS.length) {
    openVictoryModal();
  } else {
    loadLevel(findNextUnclearedIndex());
  }
});

// Victory Modal Controls
victoryPrimaryBtn.addEventListener('click', () => {
  sound.unlock();
  if (victoryPrimaryBtn.dataset.action === 'restartAll') {
    levelClearTimes.clear();
    loadLevel(0);
  } else {
    loadLevel(findNextUnclearedIndex());
  }
});

victorySecondaryBtn.addEventListener('click', closeVictoryModal);
victoryCloseIcon.addEventListener('click', closeVictoryModal);
victoryModal.addEventListener('click', (e) => {
  if (e.target === victoryModal) closeVictoryModal();
});

// How-to-Play Collapsible & Demo Modal
howtoToggle.addEventListener('click', () => {
  const collapsed = howtoCard.classList.toggle('collapsed');
  howtoToggle.setAttribute('aria-expanded', String(!collapsed));
});

function openDemoModal() {
  demoModal.classList.remove('hidden');
  demoVideo.currentTime = 0;
  demoVideo.play().catch(() => {});
}

function closeDemoModal() {
  demoModal.classList.add('hidden');
  demoVideo.pause();
}

demoTriggerBtn.addEventListener('click', () => {
  sound.unlock();
  openDemoModal();
});
demoCloseIcon.addEventListener('click', closeDemoModal);
demoCloseBtn.addEventListener('click', closeDemoModal);
demoModal.addEventListener('click', (e) => {
  if (e.target === demoModal) closeDemoModal();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!demoModal.classList.contains('hidden')) closeDemoModal();
    if (!victoryModal.classList.contains('hidden')) closeVictoryModal();
  }
});

// Initialize Level 1
loadLevel(0);
