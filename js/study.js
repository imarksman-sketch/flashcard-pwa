import { isDue, previewIntervals, reviewCard } from './srs.js';
import { renderOcclusionView } from './image-occlusion.js';
import {
  isTtsSupported,
  getTtsRate,
  setTtsRate,
  extractSpeakableEnglish,
  speakEnglish,
  stopSpeech
} from './tts.js';

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Bộ điều khiển phiên học Lật thẻ (Flashcards + SRS / Ôn tự do)
 */
export class FlashcardSession {
  constructor(container, options) {
    this.container = container;
    this.deck = options.deck;
    this.allCards = options.cards;
    this.mediaMap = options.mediaMap;
    this.mode = options.mode; // 'srs' | 'free'
    this.onSaveCard = options.onSaveCard;
    this.onExit = options.onExit;
    this.onZoom = options.onZoom;

    this.showAllMasks = false;
    this.isFlipped = false;
    this.shuffled = options.mode === 'free';
    this.ttsSupported = isTtsSupported();
    this.ttsRate = getTtsRate();
    this.deckHasEnglish = this.allCards.some(
      (c) => extractSpeakableEnglish(c.backText).term || extractSpeakableEnglish(c.frontText).term
    );

    const initialQueue =
      this.mode === 'srs'
        ? this.allCards.filter((c) => isDue(c))
        : shuffleArray(this.allCards);

    this.queue = [...initialQueue];
    this.totalInitial = this.queue.length;
    this.completedCount = 0;
    this.againCount = 0;
    this.goodCount = 0;
    this.requeuedIds = new Set();
    this.history = [];
    this.isTransitioning = false;

    this._onKeyDown = (e) => this._handleKeyDown(e);
    document.addEventListener('keydown', this._onKeyDown);

    this.render();
  }

  destroy() {
    stopSpeech();
    document.removeEventListener('keydown', this._onKeyDown);
  }

  _handleKeyDown(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    if ((e.key === 'z' || e.key === 'Z') && this.history.length > 0) {
      e.preventDefault();
      this.undo();
      return;
    }

    if (this.queue.length === 0 || this.isTransitioning) return;

    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      this.toggleFlip();
    } else if (this.isFlipped) {
      if (e.key === 'r' || e.key === 'R') {
        const speech = extractSpeakableEnglish(this.queue[0].backText);
        if (this.ttsSupported && speech.term) {
          e.preventDefault();
          const btn = this.container.querySelector('#speakTermBtn');
          this._playSpeech(speech.term, btn);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.rate(1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.rate(3);
      } else if (this.mode === 'srs') {
        if (e.key === '1') this.rate(1);
        else if (e.key === '2') this.rate(2);
        else if (e.key === '3') this.rate(3);
        else if (e.key === '4') this.rate(4);
      } else {
        if (e.key === '1') this.rate(1);
        else if (e.key === '2' || e.key === '3' || e.key === '4') this.rate(3);
      }
    }
  }

  toggleFlip() {
    if (this.isTransitioning) return;
    const cardEl = this.container.querySelector('.study-card-3d');
    if (!cardEl) return;
    stopSpeech();
    this._clearSpeakingState();
    this.isFlipped = !this.isFlipped;
    cardEl.classList.toggle('is-flipped', this.isFlipped);
    this._syncFooterControls();
  }

  _clearSpeakingState() {
    this.container.querySelectorAll('.tts-btn.is-speaking').forEach((b) => {
      b.classList.remove('is-speaking');
    });
  }

  _playSpeech(text, btn) {
    this._clearSpeakingState();
    speakEnglish(text, {
      rate: this.ttsRate,
      onStart: () => {
        if (btn) btn.classList.add('is-speaking');
      },
      onEnd: () => {
        if (btn) btn.classList.remove('is-speaking');
      }
    });
  }

  async rate(rating) {
    if (this.isTransitioning) return;
    const card = this.queue[0];
    if (!card) return;

    this.isTransitioning = true;
    stopSpeech();
    const activeBtn = this.container.querySelector(`.rate-btn[data-rate="${rating}"]`);
    if (activeBtn) {
      activeBtn.classList.add('is-active-feedback');
    }
    this.container.querySelectorAll('.rate-btn').forEach((b) => {
      b.disabled = true;
    });

    // Lưu lịch sử để hỗ trợ Hoàn tác
    this.history.push({
      card,
      prevSrs: card.srs ? { ...card.srs } : null,
      prevQueue: [...this.queue],
      prevCompletedCount: this.completedCount,
      prevAgainCount: this.againCount,
      prevGoodCount: this.goodCount
    });

    try {
      await new Promise((r) => setTimeout(r, 220));

      if (this.mode === 'srs') {
        const updatedSrs = reviewCard(card.srs, rating);
        card.srs = updatedSrs;
        await this.onSaveCard(card);
      }

      this.queue.shift();

      if (rating === 1) {
        this.againCount += 1;
        // Đưa thẻ quên vào lại cuối hàng đợi (sau tối đa 3 thẻ) để ôn lại trong phiên
        const insertAt = Math.min(this.queue.length, 3);
        this.queue.splice(insertAt, 0, card);
        this.requeuedIds.add(card.id);
      } else {
        this.goodCount += 1;
        this.completedCount += 1;
      }

      this.isFlipped = false;
      this.showAllMasks = false;
    } finally {
      this.isTransitioning = false;
    }

    this.render();
  }

  async undo() {
    if (this.isTransitioning || this.history.length === 0) return;
    this.isTransitioning = true;
    stopSpeech();
    try {
      const snap = this.history.pop();
      if (this.mode === 'srs' && snap.prevSrs) {
        snap.card.srs = snap.prevSrs;
        await this.onSaveCard(snap.card);
      }
      this.queue = snap.prevQueue;
      this.completedCount = snap.prevCompletedCount;
      this.againCount = snap.prevAgainCount;
      this.goodCount = snap.prevGoodCount;
      this.isFlipped = true;
      this.showAllMasks = false;
    } finally {
      this.isTransitioning = false;
    }
    this.render();
  }

  _syncFooterControls() {
    const flipPrompt = this.container.querySelector('#studyFlipPrompt');
    const rateBar = this.container.querySelector('#studyRateBar');
    if (flipPrompt) flipPrompt.hidden = this.isFlipped;
    if (rateBar) rateBar.hidden = !this.isFlipped;
  }

  _attachSwipe(cardWrap) {
    let startX = 0;
    let startY = 0;
    let deltaX = 0;
    let tracking = false;
    let moved = false;

    cardWrap.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        if (e.target.closest('button')) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        deltaX = 0;
        tracking = true;
        moved = false;
        cardWrap.style.transition = 'none';
      },
      { passive: true }
    );

    cardWrap.addEventListener(
      'touchmove',
      (e) => {
        if (!tracking || e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (!moved && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10) {
          tracking = false;
          cardWrap.style.transform = '';
          return;
        }
        if (Math.abs(dx) > 12) {
          moved = true;
          deltaX = dx;
          const rot = Math.max(-10, Math.min(10, dx / 18));
          cardWrap.style.transform = `translateX(${dx}px) rotate(${rot}deg)`;
          cardWrap.classList.toggle('swipe-left-hint', dx < -45);
          cardWrap.classList.toggle('swipe-right-hint', dx > 45);
        }
      },
      { passive: true }
    );

    cardWrap.addEventListener('touchend', () => {
      if (!tracking) return;
      tracking = false;
      cardWrap.style.transition = 'transform 0.2s ease';
      cardWrap.style.transform = '';
      cardWrap.classList.remove('swipe-left-hint', 'swipe-right-hint');

      if (moved && Math.abs(deltaX) > 90 && this.isFlipped) {
        if (deltaX < 0) {
          this.rate(1);
        } else {
          this.rate(3);
        }
      }
    });
  }

  render() {
    if (this.queue.length === 0) {
      this._renderSummary();
      return;
    }

    const card = this.queue[0];
    const progressPct =
      this.totalInitial > 0
        ? Math.min(100, Math.round((this.completedCount / this.totalInitial) * 100))
        : 0;
    const intervals = previewIntervals(card.srs);
    const frontSpeech = this.ttsSupported ? extractSpeakableEnglish(card.frontText) : { term: '', full: '' };
    const backSpeech = this.ttsSupported ? extractSpeakableEnglish(card.backText) : { term: '', full: '' };

    this.container.innerHTML = `
      <div class="study-shell">
        <div class="study-topbar">
          <button type="button" class="btn btn-ghost btn-sm" id="studyBackBtn">← Thoát</button>
          <div class="study-meta">
            <span class="study-deck-title">${escapeHtml(this.deck.name)}</span>
            <span class="study-counter">${this.mode === 'srs' ? 'Lặp lại ngắt quãng' : 'Ôn tự do'} • Còn ${this.queue.length} thẻ</span>
          </div>
          <div class="study-topbar-actions">
            ${
              this.ttsSupported && this.deckHasEnglish
                ? `<button type="button" class="btn btn-ghost btn-sm" id="studyTtsRateBtn" title="Chuyển tốc độ phát âm (1.0x / 0.8x)">${
                    this.ttsRate < 1 ? '🐢 0.8x' : '⚡ 1.0x'
                  }</button>`
                : ''
            }
            <button type="button" class="btn btn-ghost btn-sm" id="studyUndoBtn" title="Hoàn tác thẻ vừa bấm (Z)" ${
              this.history.length === 0 ? 'disabled' : ''
            }>↩ <span class="hide-xs">Hoàn tác</span></button>
            ${
              this.mode === 'free'
                ? `<button type="button" class="btn btn-ghost btn-sm" id="studyShuffleBtn" title="Trộn thứ tự">🔀 <span class="hide-xs">Trộn</span></button>`
                : `<span class="badge badge-primary">SRS</span>`
            }
          </div>
        </div>

        <div class="progress-track">
          <div class="progress-fill" style="width: ${progressPct}%"></div>
        </div>

        <div class="study-stage">
          <div class="study-card-wrap" id="studyCardWrap">
            <div class="study-card-3d ${this.isFlipped ? 'is-flipped' : ''}" id="studyCard3d">
              <div class="study-face study-face-front">
                <div class="face-header">
                  <span class="face-tag">Mặt trước</span>
                  <div class="face-header-actions">
                    ${
                      frontSpeech.term
                        ? `<button type="button" class="btn btn-xs btn-ghost tts-btn" id="speakFrontBtn" title="Nghe phát âm tiếng Anh">🔊 Nghe</button>`
                        : ''
                    }
                    ${
                      card.type === 'occlusion'
                        ? `<button type="button" class="btn btn-xs btn-ghost occ-toggle-btn" id="occToggleFrontBtn">${
                            this.showAllMasks ? '🙈 Ẩn ô khác' : '👁️ Hiện ô khác'
                          }</button>`
                        : ''
                    }
                  </div>
                </div>
                <div class="face-body" id="frontFaceBody"></div>
                <div class="face-hint">Chạm vào thẻ hoặc nhấn Space để lật</div>
              </div>

              <div class="study-face study-face-back">
                <div class="face-header">
                  <span class="face-tag face-tag-back">Đáp án</span>
                  <div class="face-header-actions">
                    ${
                      backSpeech.term
                        ? `<button type="button" class="btn btn-xs btn-ghost tts-btn" id="speakTermBtn" title="Nghe phát âm thuật ngữ (Phím R)">🔊 Thuật ngữ</button>`
                        : ''
                    }
                    ${
                      backSpeech.full && backSpeech.full !== backSpeech.term
                        ? `<button type="button" class="btn btn-xs btn-ghost tts-btn" id="speakFullBtn" title="Nghe cả 2 dòng tiếng Anh">🔊 Cả 2 dòng</button>`
                        : ''
                    }
                    ${
                      card.type === 'occlusion'
                        ? `<button type="button" class="btn btn-xs btn-ghost occ-toggle-btn" id="occToggleBackBtn">${
                            this.showAllMasks ? '🙈 Ẩn ô khác' : '👁️ Hiện tất cả'
                          }</button>`
                        : ''
                    }
                  </div>
                </div>
                <div class="face-body" id="backFaceBody"></div>
                <div class="face-hint">Vuốt trái (Quên) / phải (Nhớ) hoặc chọn mức bên dưới</div>
              </div>
            </div>
          </div>
        </div>

        <div class="study-controls">
          <div id="studyFlipPrompt" ${this.isFlipped ? 'hidden' : ''}>
            <button type="button" class="btn btn-primary btn-lg btn-block" id="studyFlipBtn">
              Lật xem đáp án
            </button>
          </div>

          <div id="studyRateBar" class="rate-bar" ${this.isFlipped ? '' : 'hidden'}>
            ${
              this.mode === 'srs'
                ? `
              <button type="button" class="rate-btn rate-again" data-rate="1">
                <span class="rate-label">Quên</span>
                <span class="rate-time">${intervals[1]}</span>
              </button>
              <button type="button" class="rate-btn rate-hard" data-rate="2">
                <span class="rate-label">Khó</span>
                <span class="rate-time">${intervals[2]}</span>
              </button>
              <button type="button" class="rate-btn rate-good" data-rate="3">
                <span class="rate-label">Nhớ</span>
                <span class="rate-time">${intervals[3]}</span>
              </button>
              <button type="button" class="rate-btn rate-easy" data-rate="4">
                <span class="rate-label">Dễ</span>
                <span class="rate-time">${intervals[4]}</span>
              </button>
            `
                : `
              <button type="button" class="rate-btn rate-again" data-rate="1">
                <span class="rate-label">Cần ôn lại</span>
                <span class="rate-time">Đưa xuống sau</span>
              </button>
              <button type="button" class="rate-btn rate-good" data-rate="3">
                <span class="rate-label">Đã nhớ</span>
                <span class="rate-time">Thẻ tiếp theo</span>
              </button>
            `
            }
          </div>
        </div>
      </div>
    `;

    // Render nội dung mặt trước & mặt sau
    const frontBody = this.container.querySelector('#frontFaceBody');
    const backBody = this.container.querySelector('#backFaceBody');
    this._renderCardFace(frontBody, card, 'front');
    this._renderCardFace(backBody, card, 'back');

    // Gắn sự kiện
    this.container.querySelector('#studyBackBtn').addEventListener('click', () => {
      this.destroy();
      this.onExit();
    });

    const undoBtn = this.container.querySelector('#studyUndoBtn');
    if (undoBtn) {
      undoBtn.addEventListener('click', () => this.undo());
    }

    const ttsRateBtn = this.container.querySelector('#studyTtsRateBtn');
    if (ttsRateBtn) {
      ttsRateBtn.addEventListener('click', () => {
        this.ttsRate = setTtsRate(this.ttsRate < 1 ? 1.0 : 0.8);
        ttsRateBtn.textContent = this.ttsRate < 1 ? '🐢 0.8x' : '⚡ 1.0x';
      });
    }

    const speakFrontBtn = this.container.querySelector('#speakFrontBtn');
    if (speakFrontBtn) {
      speakFrontBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._playSpeech(frontSpeech.term, speakFrontBtn);
      });
    }

    const speakTermBtn = this.container.querySelector('#speakTermBtn');
    if (speakTermBtn) {
      speakTermBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._playSpeech(backSpeech.term, speakTermBtn);
      });
    }

    const speakFullBtn = this.container.querySelector('#speakFullBtn');
    if (speakFullBtn) {
      speakFullBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._playSpeech(backSpeech.full, speakFullBtn);
      });
    }

    const shuffleBtn = this.container.querySelector('#studyShuffleBtn');
    if (shuffleBtn) {
      shuffleBtn.addEventListener('click', () => {
        this.queue = shuffleArray(this.queue);
        this.isFlipped = false;
        this.render();
      });
    }

    const card3d = this.container.querySelector('#studyCard3d');
    card3d.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      this.toggleFlip();
    });

    this.container.querySelector('#studyFlipBtn').addEventListener('click', () => this.toggleFlip());

    this.container.querySelectorAll('.rate-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const r = Number(btn.dataset.rate);
        this.rate(r);
      });
    });

    this.container.querySelectorAll('.occ-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.showAllMasks = !this.showAllMasks;
        this._renderCardFace(frontBody, card, 'front');
        this._renderCardFace(backBody, card, 'back');
        this.container.querySelectorAll('.occ-toggle-btn').forEach((b) => {
          b.textContent = this.showAllMasks ? '🙈 Ẩn ô khác' : '👁️ Hiện ô khác';
        });
      });
    });

    this._attachSwipe(this.container.querySelector('#studyCardWrap'));
  }

  _renderCardFace(container, card, side) {
    container.innerHTML = '';

    if (card.type === 'occlusion') {
      if (card.frontText && side === 'front') {
        const prompt = document.createElement('div');
        prompt.className = 'card-face-text card-face-prompt';
        prompt.textContent = card.frontText;
        container.appendChild(prompt);
      }

      const media = this.mediaMap.get(card.occlusionImageId);
      if (media) {
        const occWrap = document.createElement('div');
        occWrap.className = 'occ-face-wrap';
        renderOcclusionView(
          occWrap,
          media.dataUrl,
          card.masks || [],
          card.activeMaskId,
          side === 'back',
          this.showAllMasks,
          { onZoom: this.onZoom }
        );
        container.appendChild(occWrap);
      }

      if (side === 'back') {
        const activeMask = (card.masks || []).find((m) => m.id === card.activeMaskId);
        const ans = activeMask?.label || card.backText;
        if (ans) {
          const ansEl = document.createElement('div');
          ansEl.className = 'card-face-text card-occ-answer';
          ansEl.textContent = ans;
          container.appendChild(ansEl);
        }
      }
      return;
    }

    // Thẻ Basic (chữ + ảnh)
    const text = side === 'front' ? card.frontText : card.backText;
    const imgId = side === 'front' ? card.frontImageId : card.backImageId;
    const media = imgId ? this.mediaMap.get(imgId) : null;

    if (media) {
      const imgWrap = document.createElement('div');
      imgWrap.className = 'face-image-wrap';
      const img = document.createElement('img');
      img.src = media.dataUrl;
      img.alt = side === 'front' ? 'Ảnh mặt trước' : 'Ảnh mặt sau';
      img.className = 'face-image';
      imgWrap.appendChild(img);

      const zoomBtn = document.createElement('button');
      zoomBtn.type = 'button';
      zoomBtn.className = 'img-zoom-btn';
      zoomBtn.title = 'Phóng to ảnh';
      zoomBtn.textContent = '🔍';
      zoomBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onZoom?.(media.dataUrl);
      });
      imgWrap.appendChild(zoomBtn);
      container.appendChild(imgWrap);
    }

    if (text) {
      const textEl = document.createElement('div');
      textEl.className = 'card-face-text';
      textEl.textContent = text;
      container.appendChild(textEl);
    }

    if (!media && !text) {
      const empty = document.createElement('div');
      empty.className = 'muted-hint';
      empty.textContent = '(Trống)';
      container.appendChild(empty);
    }
  }

  _renderSummary() {
    const totalActions = this.goodCount + this.againCount;
    const accuracy = totalActions > 0 ? Math.round((this.goodCount / totalActions) * 100) : 100;

    this.container.innerHTML = `
      <div class="study-shell">
        <div class="summary-card">
          <div class="summary-emoji">🎉</div>
          <h2>Hoàn thành phiên học!</h2>
          <p class="muted-hint">Bộ thẻ: <strong>${escapeHtml(this.deck.name)}</strong></p>

          <div class="summary-stats">
            <div class="stat-box">
              <div class="stat-value">${this.totalInitial}</div>
              <div class="stat-label">Thẻ đã ôn</div>
            </div>
            <div class="stat-box">
              <div class="stat-value">${accuracy}%</div>
              <div class="stat-label">Tỉ lệ nhớ</div>
            </div>
            <div class="stat-box">
              <div class="stat-value">${this.againCount}</div>
              <div class="stat-label">Lượt quên</div>
            </div>
          </div>

          <div class="summary-actions">
            ${
              this.history.length > 0
                ? `<button type="button" class="btn btn-ghost" id="summaryUndoBtn">↩ Hoàn tác thẻ cuối</button>`
                : ''
            }
            <button type="button" class="btn btn-primary" id="summaryExitBtn">Quay lại bộ thẻ</button>
            <button type="button" class="btn btn-secondary" id="summaryRestartBtn">Ôn tự do lại từ đầu</button>
          </div>
        </div>
      </div>
    `;

    const summaryUndoBtn = this.container.querySelector('#summaryUndoBtn');
    if (summaryUndoBtn) {
      summaryUndoBtn.addEventListener('click', () => this.undo());
    }
    this.container.querySelector('#summaryExitBtn').addEventListener('click', () => {
      this.destroy();
      this.onExit();
    });
    this.container.querySelector('#summaryRestartBtn').addEventListener('click', () => {
      this.restartFree();
    });
  }

  restartFree() {
    this.mode = 'free';
    this.shuffled = true;
    this.queue = shuffleArray(this.allCards);
    this.totalInitial = this.queue.length;
    this.completedCount = 0;
    this.againCount = 0;
    this.goodCount = 0;
    this.requeuedIds.clear();
    this.history = [];
    this.isFlipped = false;
    this.showAllMasks = false;
    this.isTransitioning = false;
    this.render();
  }
}

/**
 * Bộ điều khiển Trắc nghiệm 4 đáp án (Quiz Mode)
 */
export class QuizSession {
  constructor(container, options) {
    this.container = container;
    this.deck = options.deck;
    this.allCards = options.cards;
    this.mediaMap = options.mediaMap;
    this.onExit = options.onExit;
    this.onZoom = options.onZoom;

    this.questions = this._buildQuestions(options.targetCards || this.allCards);
    this.currentIndex = 0;
    this.score = 0;
    this.wrongCards = [];
    this.answered = false;

    this._onKeyDown = (e) => {
      if (this.currentIndex >= this.questions.length) return;
      if (!this.answered && ['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        const btn = this.container.querySelectorAll('.quiz-option')[idx];
        if (btn) btn.click();
      } else if (this.answered && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        const nextBtn = this.container.querySelector('#quizNextBtn');
        if (nextBtn) nextBtn.click();
      }
    };
    document.addEventListener('keydown', this._onKeyDown);

    this.render();
  }

  destroy() {
    stopSpeech();
    document.removeEventListener('keydown', this._onKeyDown);
  }

  _getCardAnswerPayload(card) {
    if (card.type === 'occlusion') {
      const mask = (card.masks || []).find((m) => m.id === card.activeMaskId);
      const label = (mask?.label || card.backText || '').trim();
      return {
        text: label,
        imageId: null,
        key: label ? `text:${label.toLowerCase()}` : null
      };
    }
    const text = (card.backText || '').trim();
    const imageId = card.backImageId || null;
    if (!text && !imageId) return { text: '', imageId: null, key: null };
    return {
      text,
      imageId,
      key: text ? `text:${text.toLowerCase()}` : `img:${imageId}`
    };
  }

  _buildQuestions(sourceCards) {
    // Tập hợp kho đáp án ứng viên từ toàn bộ bộ thẻ
    const pool = [];
    const seenKeys = new Set();
    for (const c of this.allCards) {
      const ans = this._getCardAnswerPayload(c);
      if (ans.key && !seenKeys.has(ans.key)) {
        seenKeys.add(ans.key);
        pool.push({ ...ans, cardId: c.id });
      }
    }

    const questions = [];
    const shuffled = shuffleArray(sourceCards);

    for (const card of shuffled) {
      const correct = this._getCardAnswerPayload(card);
      if (!correct.key) continue;

      const distractors = shuffleArray(pool.filter((p) => p.key !== correct.key)).slice(0, 3);
      if (distractors.length === 0) continue;

      const options = shuffleArray([
        { ...correct, isCorrect: true },
        ...distractors.map((d) => ({ ...d, isCorrect: false }))
      ]);

      questions.push({ card, options });
    }

    return questions;
  }

  render() {
    if (this.questions.length === 0) {
      this.destroy();
      this.container.innerHTML = `
        <div class="study-shell">
          <div class="summary-card">
            <div class="summary-emoji">📝</div>
            <h2>Chưa đủ dữ liệu để tạo Trắc nghiệm</h2>
            <p class="muted-hint">
              Cần ít nhất <strong>2 thẻ</strong> có đáp án khác nhau (hoặc nhãn trên ô che ảnh) trong bộ thẻ này để tạo câu hỏi trắc nghiệm.
            </p>
            <button type="button" class="btn btn-primary" id="quizEmptyBack">Quay lại bộ thẻ</button>
          </div>
        </div>
      `;
      this.container.querySelector('#quizEmptyBack').addEventListener('click', () => this.onExit());
      return;
    }

    if (this.currentIndex >= this.questions.length) {
      this._renderSummary();
      return;
    }

    const q = this.questions[this.currentIndex];
    const progressPct = Math.round((this.currentIndex / this.questions.length) * 100);
    this.answered = false;

    this.container.innerHTML = `
      <div class="study-shell">
        <div class="study-topbar">
          <button type="button" class="btn btn-ghost btn-sm" id="quizBackBtn">← Thoát</button>
          <div class="study-meta">
            <span class="study-deck-title">${escapeHtml(this.deck.name)}</span>
            <span class="study-counter">Câu ${this.currentIndex + 1} / ${this.questions.length} • Đúng ${this.score}</span>
          </div>
          <span class="badge badge-info">Trắc nghiệm</span>
        </div>

        <div class="progress-track">
          <div class="progress-fill" style="width: ${progressPct}%"></div>
        </div>

        <div class="quiz-card">
          <div class="quiz-question" id="quizQuestionBox"></div>
          <div class="quiz-options" id="quizOptionsBox"></div>
          <div class="quiz-footer" id="quizFooter" hidden>
            <div class="quiz-feedback" id="quizFeedbackText"></div>
            <button type="button" class="btn btn-primary" id="quizNextBtn">
              ${this.currentIndex + 1 < this.questions.length ? 'Câu tiếp theo →' : 'Xem kết quả'}
            </button>
          </div>
        </div>
      </div>
    `;

    const qBox = this.container.querySelector('#quizQuestionBox');
    this._renderQuestion(qBox, q.card);

    const optsBox = this.container.querySelector('#quizOptionsBox');
    q.options.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quiz-option';
      btn.dataset.index = String(idx);

      const numBadge = document.createElement('span');
      numBadge.className = 'quiz-opt-num';
      numBadge.textContent = String(idx + 1);
      btn.appendChild(numBadge);

      const content = document.createElement('div');
      content.className = 'quiz-opt-content';
      if (opt.imageId) {
        const media = this.mediaMap.get(opt.imageId);
        if (media) {
          const img = document.createElement('img');
          img.src = media.dataUrl;
          img.alt = 'Ảnh đáp án';
          img.className = 'quiz-opt-img';
          content.appendChild(img);
        }
      }
      if (opt.text) {
        const span = document.createElement('span');
        span.textContent = opt.text;
        content.appendChild(span);
      }
      btn.appendChild(content);

      btn.addEventListener('click', () => this._selectOption(btn, opt, q));
      optsBox.appendChild(btn);
    });

    this.container.querySelector('#quizBackBtn').addEventListener('click', () => {
      this.destroy();
      this.onExit();
    });

    this.container.querySelector('#quizNextBtn').addEventListener('click', () => {
      this.currentIndex += 1;
      this.render();
    });
  }

  _renderQuestion(container, card) {
    container.innerHTML = '';
    if (card.type === 'occlusion') {
      const prompt = document.createElement('div');
      prompt.className = 'quiz-q-text';
      prompt.textContent = card.frontText || 'Chọn đáp án đúng cho phần đang đánh dấu:';
      container.appendChild(prompt);

      const media = this.mediaMap.get(card.occlusionImageId);
      if (media) {
        const occWrap = document.createElement('div');
        occWrap.className = 'occ-face-wrap';
        renderOcclusionView(occWrap, media.dataUrl, card.masks || [], card.activeMaskId, false, false, {
          onZoom: this.onZoom
        });
        container.appendChild(occWrap);
      }
      return;
    }

    if (card.frontImageId) {
      const media = this.mediaMap.get(card.frontImageId);
      if (media) {
        const imgWrap = document.createElement('div');
        imgWrap.className = 'face-image-wrap';
        const img = document.createElement('img');
        img.src = media.dataUrl;
        img.alt = 'Ảnh câu hỏi';
        img.className = 'face-image';
        imgWrap.appendChild(img);

        const zoomBtn = document.createElement('button');
        zoomBtn.type = 'button';
        zoomBtn.className = 'img-zoom-btn';
        zoomBtn.textContent = '🔍';
        zoomBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onZoom?.(media.dataUrl);
        });
        imgWrap.appendChild(zoomBtn);
        container.appendChild(imgWrap);
      }
    }

    if (card.frontText) {
      const txt = document.createElement('div');
      txt.className = 'quiz-q-text';
      txt.textContent = card.frontText;
      container.appendChild(txt);
    }
  }

  _selectOption(selectedBtn, selectedOpt, q) {
    if (this.answered) return;
    this.answered = true;

    const allBtns = this.container.querySelectorAll('.quiz-option');
    allBtns.forEach((b, idx) => {
      b.disabled = true;
      if (q.options[idx].isCorrect) {
        b.classList.add('is-correct');
      }
    });

    const feedback = this.container.querySelector('#quizFeedbackText');
    if (selectedOpt.isCorrect) {
      this.score += 1;
      feedback.textContent = '✅ Chính xác!';
      feedback.className = 'quiz-feedback is-ok';
    } else {
      selectedBtn.classList.add('is-wrong');
      this.wrongCards.push(q.card);
      feedback.textContent = '❌ Chưa đúng — xem đáp án màu xanh.';
      feedback.className = 'quiz-feedback is-err';
    }

    this.container.querySelector('#quizFooter').hidden = false;
  }

  _renderSummary() {
    const pct = Math.round((this.score / this.questions.length) * 100);
    this.container.innerHTML = `
      <div class="study-shell">
        <div class="summary-card">
          <div class="summary-emoji">${pct >= 80 ? '🏆' : pct >= 50 ? '👍' : '💪'}</div>
          <h2>Kết quả Trắc nghiệm</h2>
          <p class="muted-hint">Bộ thẻ: <strong>${escapeHtml(this.deck.name)}</strong></p>

          <div class="summary-stats">
            <div class="stat-box">
              <div class="stat-value">${this.score}/${this.questions.length}</div>
              <div class="stat-label">Câu đúng</div>
            </div>
            <div class="stat-box">
              <div class="stat-value">${pct}%</div>
              <div class="stat-label">Điểm số</div>
            </div>
            <div class="stat-box">
              <div class="stat-value">${this.wrongCards.length}</div>
              <div class="stat-label">Câu sai</div>
            </div>
          </div>

          <div class="summary-actions">
            <button type="button" class="btn btn-primary" id="quizExitBtn">Quay lại bộ thẻ</button>
            ${
              this.wrongCards.length > 0
                ? `<button type="button" class="btn btn-warning" id="quizRetryWrongBtn">Làm lại ${this.wrongCards.length} câu sai</button>`
                : `<button type="button" class="btn btn-secondary" id="quizRetryAllBtn">Làm lại toàn bộ</button>`
            }
          </div>
        </div>
      </div>
    `;

    this.container.querySelector('#quizExitBtn').addEventListener('click', () => {
      this.destroy();
      this.onExit();
    });
    const retryWrong = this.container.querySelector('#quizRetryWrongBtn');
    if (retryWrong) {
      retryWrong.addEventListener('click', () => {
        this.restart(this.wrongCards);
      });
    }
    const retryAll = this.container.querySelector('#quizRetryAllBtn');
    if (retryAll) {
      retryAll.addEventListener('click', () => {
        this.restart(this.allCards);
      });
    }
  }

  restart(targetCards) {
    this.questions = this._buildQuestions(targetCards);
    this.currentIndex = 0;
    this.score = 0;
    this.wrongCards = [];
    this.answered = false;
    this.render();
  }
}
