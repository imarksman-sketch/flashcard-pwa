import {
  generateId,
  saveMediaFromBlob,
  getMedia,
  getCardsByOcclusionGroup,
  saveCardsBatch,
  deleteCard,
  cleanupUnusedMedia
} from './db.js';
import { defaultSrs } from './srs.js';

/**
 * Hiển thị ảnh kèm các ô che (Image Occlusion) trong chế độ học hoặc xem trước.
 * Tọa độ chuẩn hóa (0..1) được quy đổi sang % để khớp chính xác trên mọi kích thước màn hình.
 */
export function renderOcclusionView(
  container,
  imageDataUrl,
  masks = [],
  activeMaskId = null,
  revealed = false,
  showAll = false,
  options = {}
) {
  container.innerHTML = '';

  const stage = document.createElement('div');
  stage.className = 'occ-view-stage';

  const img = document.createElement('img');
  img.src = imageDataUrl;
  img.alt = 'Ảnh che nhãn';
  img.className = 'occ-view-img';
  img.draggable = false;
  stage.appendChild(img);

  const overlay = document.createElement('div');
  overlay.className = 'occ-view-overlay';

  masks.forEach((m, index) => {
    const isTarget = m.id === activeMaskId;
    const box = document.createElement('div');
    box.className = 'occ-mask-box';
    box.style.left = `${m.x * 100}%`;
    box.style.top = `${m.y * 100}%`;
    box.style.width = `${m.w * 100}%`;
    box.style.height = `${m.h * 100}%`;

    if (isTarget) {
      if (revealed) {
        box.classList.add('occ-mask-target-revealed');
        if (m.label) {
          const pill = document.createElement('span');
          pill.className = 'occ-mask-answer-pill';
          pill.textContent = m.label;
          box.appendChild(pill);
        }
      } else {
        box.classList.add('occ-mask-target-hidden');
        const q = document.createElement('span');
        q.className = 'occ-mask-q';
        q.textContent = '?';
        box.appendChild(q);
      }
    } else {
      if (showAll) {
        box.classList.add('occ-mask-other-revealed');
      } else {
        box.classList.add('occ-mask-other-hidden');
        const num = document.createElement('span');
        num.className = 'occ-mask-num';
        num.textContent = String(index + 1);
        box.appendChild(num);
      }
    }

    overlay.appendChild(box);
  });

  stage.appendChild(overlay);

  if (options.onZoom) {
    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'img-zoom-btn';
    zoomBtn.title = 'Phóng to ảnh';
    zoomBtn.setAttribute('aria-label', 'Phóng to ảnh');
    zoomBtn.innerHTML = '🔍';
    zoomBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      options.onZoom(imageDataUrl);
    });
    stage.appendChild(zoomBtn);
  }

  container.appendChild(stage);
}

/**
 * Bộ điều khiển trình chỉnh sửa Image Occlusion trong Modal.
 */
export class OcclusionEditor {
  constructor(elements, callbacks) {
    this.els = elements;
    this.callbacks = callbacks;

    this.deckId = null;
    this.groupId = null;
    this.imageId = null;
    this.imageDataUrl = null;
    this.pendingBlob = null;
    this.masks = [];
    this.selectedMaskId = null;
    this.promptText = '';

    // Trạng thái thao tác con trỏ (Pointer Events)
    this.interaction = null; // { mode: 'draw' | 'move', startX, startY, origMask, draftEl }

    this._bindEvents();
  }

  _bindEvents() {
    const {
      modal,
      fileInput,
      canvasOverlay,
      labelInput,
      deleteMaskBtn,
      clearMasksBtn,
      saveBtn,
      closeBtns,
      pasteZone
    } = this.els;

    closeBtns.forEach((btn) => {
      btn.addEventListener('click', () => this.close());
    });

    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) {
        await this.loadBlob(file);
      }
      fileInput.value = '';
    });

    // Hỗ trợ dán ảnh từ clipboard khi modal đang mở
    this._onPaste = async (e) => {
      if (modal.hidden) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const blob = item.getAsFile();
          if (blob) await this.loadBlob(blob);
          break;
        }
      }
    };
    document.addEventListener('paste', this._onPaste);

    if (pasteZone) {
      pasteZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        pasteZone.classList.add('drag-over');
      });
      pasteZone.addEventListener('dragleave', () => {
        pasteZone.classList.remove('drag-over');
      });
      pasteZone.addEventListener('drop', async (e) => {
        e.preventDefault();
        pasteZone.classList.remove('drag-over');
        const file = e.dataTransfer?.files?.[0];
        if (file && file.type.startsWith('image/')) {
          await this.loadBlob(file);
        }
      });
    }

    // Pointer Events cho chuột, ngón tay iPhone/iPad và Apple Pencil
    canvasOverlay.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    canvasOverlay.addEventListener('pointermove', (e) => this._onPointerMove(e));
    canvasOverlay.addEventListener('pointerup', (e) => this._onPointerUp(e));
    canvasOverlay.addEventListener('pointercancel', (e) => this._onPointerCancel(e));

    labelInput.addEventListener('input', () => {
      const m = this.masks.find((x) => x.id === this.selectedMaskId);
      if (m) {
        m.label = labelInput.value;
        this._renderMasks();
        this._renderMaskList();
      }
    });

    deleteMaskBtn.addEventListener('click', () => {
      if (!this.selectedMaskId) return;
      this.masks = this.masks.filter((m) => m.id !== this.selectedMaskId);
      this.selectedMaskId = this.masks.length ? this.masks[this.masks.length - 1].id : null;
      this._renderMasks();
      this._renderMaskList();
      this._syncInspector();
    });

    clearMasksBtn.addEventListener('click', () => {
      if (!this.masks.length) return;
      this.masks = [];
      this.selectedMaskId = null;
      this._renderMasks();
      this._renderMaskList();
      this._syncInspector();
    });

    saveBtn.addEventListener('click', () => this.save());
  }

  async open({ deckId, groupId = null }) {
    this.deckId = deckId;
    this.groupId = groupId;
    this.imageId = null;
    this.imageDataUrl = null;
    this.pendingBlob = null;
    this.masks = [];
    this.selectedMaskId = null;
    this.promptText = 'Điền tên phần được đánh dấu trên hình';

    if (groupId) {
      const existing = await getCardsByOcclusionGroup(groupId);
      if (existing.length > 0) {
        const first = existing[0];
        this.imageId = first.occlusionImageId;
        this.promptText = first.frontText || this.promptText;
        this.masks = (first.masks || []).map((m) => ({ ...m }));
        this.selectedMaskId = this.masks[0]?.id || null;
        if (this.imageId) {
          const media = await getMedia(this.imageId);
          if (media) this.imageDataUrl = media.dataUrl;
        }
      }
    }

    this.els.promptInput.value = this.promptText;
    this._updateStageUI();
    this.els.modal.hidden = false;
  }

  close() {
    this.els.modal.hidden = true;
    this.interaction = null;
    cleanupUnusedMedia().catch(() => {});
  }

  async loadBlob(blob) {
    try {
      this.els.saveBtn.disabled = true;
      const media = await saveMediaFromBlob(blob);
      this.imageId = media.id;
      this.imageDataUrl = media.dataUrl;
      this._updateStageUI();
    } catch (err) {
      this.callbacks.onToast?.('Không thể tải ảnh: ' + err.message, 'error');
    } finally {
      this.els.saveBtn.disabled = false;
    }
  }

  _updateStageUI() {
    const hasImg = Boolean(this.imageDataUrl);
    this.els.emptyState.hidden = hasImg;
    this.els.editorStageWrap.hidden = !hasImg;
    this.els.toolsPanel.hidden = !hasImg;

    if (hasImg) {
      this.els.stageImg.src = this.imageDataUrl;
    } else {
      this.els.stageImg.removeAttribute('src');
    }
    this._renderMasks();
    this._renderMaskList();
    this._syncInspector();
  }

  _getNormalizedPoint(clientX, clientY) {
    const rect = this.els.canvasOverlay.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { x, y, rect };
  }

  _onPointerDown(e) {
    if (!this.imageDataUrl) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;

    e.preventDefault();
    this.els.canvasOverlay.setPointerCapture(e.pointerId);

    const maskEl = e.target.closest('.occ-edit-mask');
    const pt = this._getNormalizedPoint(e.clientX, e.clientY);

    if (maskEl) {
      const id = maskEl.dataset.maskId;
      this.selectedMaskId = id;
      const mask = this.masks.find((m) => m.id === id);
      if (mask) {
        this.interaction = {
          mode: 'move',
          pointerId: e.pointerId,
          startX: pt.x,
          startY: pt.y,
          origX: mask.x,
          origY: mask.y,
          mask
        };
      }
      this._renderMasks();
      this._renderMaskList();
      this._syncInspector();
      return;
    }

    // Bắt đầu vẽ ô che mới
    const draftEl = document.createElement('div');
    draftEl.className = 'occ-edit-mask occ-draft';
    this.els.canvasOverlay.appendChild(draftEl);

    this.interaction = {
      mode: 'draw',
      pointerId: e.pointerId,
      startX: pt.x,
      startY: pt.y,
      currX: pt.x,
      currY: pt.y,
      draftEl
    };
  }

  _onPointerMove(e) {
    if (!this.interaction || this.interaction.pointerId !== e.pointerId) return;
    e.preventDefault();
    const pt = this._getNormalizedPoint(e.clientX, e.clientY);

    if (this.interaction.mode === 'move') {
      const dx = pt.x - this.interaction.startX;
      const dy = pt.y - this.interaction.startY;
      const m = this.interaction.mask;
      m.x = Math.max(0, Math.min(1 - m.w, this.interaction.origX + dx));
      m.y = Math.max(0, Math.min(1 - m.h, this.interaction.origY + dy));
      const el = this.els.canvasOverlay.querySelector(`[data-mask-id="${m.id}"]`);
      if (el) {
        el.style.left = `${m.x * 100}%`;
        el.style.top = `${m.y * 100}%`;
      }
    } else if (this.interaction.mode === 'draw') {
      this.interaction.currX = pt.x;
      this.interaction.currY = pt.y;
      const x = Math.min(this.interaction.startX, pt.x);
      const y = Math.min(this.interaction.startY, pt.y);
      const w = Math.abs(pt.x - this.interaction.startX);
      const h = Math.abs(pt.y - this.interaction.startY);
      const d = this.interaction.draftEl;
      d.style.left = `${x * 100}%`;
      d.style.top = `${y * 100}%`;
      d.style.width = `${w * 100}%`;
      d.style.height = `${h * 100}%`;
    }
  }

  _onPointerUp(e) {
    if (!this.interaction || this.interaction.pointerId !== e.pointerId) return;
    if (this.els.canvasOverlay.hasPointerCapture(e.pointerId)) {
      this.els.canvasOverlay.releasePointerCapture(e.pointerId);
    }

    if (this.interaction.mode === 'draw') {
      const pt = this._getNormalizedPoint(e.clientX, e.clientY);
      const x = Math.min(this.interaction.startX, pt.x);
      const y = Math.min(this.interaction.startY, pt.y);
      const w = Math.abs(pt.x - this.interaction.startX);
      const h = Math.abs(pt.y - this.interaction.startY);
      this.interaction.draftEl.remove();

      // Bỏ qua các cú chạm quá nhỏ (nhầm lẫn)
      if (w >= 0.03 && h >= 0.025) {
        const newMask = {
          id: generateId('m'),
          x: Number(x.toFixed(4)),
          y: Number(y.toFixed(4)),
          w: Number(w.toFixed(4)),
          h: Number(h.toFixed(4)),
          label: ''
        };
        this.masks.push(newMask);
        this.selectedMaskId = newMask.id;
        this._renderMasks();
        this._renderMaskList();
        this._syncInspector();
        // Focus vào ô nhập nhãn nếu đang trên màn hình rộng
        if (window.innerWidth >= 768) {
          this.els.labelInput.focus();
        }
      }
    } else if (this.interaction.mode === 'move') {
      const m = this.interaction.mask;
      m.x = Number(m.x.toFixed(4));
      m.y = Number(m.y.toFixed(4));
    }

    this.interaction = null;
  }

  _onPointerCancel(e) {
    if (!this.interaction || this.interaction.pointerId !== e.pointerId) return;
    if (this.interaction.draftEl) {
      this.interaction.draftEl.remove();
    }
    this.interaction = null;
  }

  _renderMasks() {
    const overlay = this.els.canvasOverlay;
    overlay.innerHTML = '';
    this.masks.forEach((m, index) => {
      const el = document.createElement('div');
      el.className = 'occ-edit-mask';
      if (m.id === this.selectedMaskId) {
        el.classList.add('is-selected');
      }
      el.dataset.maskId = m.id;
      el.style.left = `${m.x * 100}%`;
      el.style.top = `${m.y * 100}%`;
      el.style.width = `${m.w * 100}%`;
      el.style.height = `${m.h * 100}%`;

      const badge = document.createElement('span');
      badge.className = 'occ-edit-badge';
      badge.textContent = m.label ? `${index + 1}. ${m.label}` : String(index + 1);
      el.appendChild(badge);
      overlay.appendChild(el);
    });

    this.els.maskCountBadge.textContent = `${this.masks.length} ô che`;
  }

  _renderMaskList() {
    const list = this.els.maskList;
    list.innerHTML = '';
    if (this.masks.length === 0) {
      list.innerHTML = '<span class="muted-hint">Kéo ngón tay hoặc chuột trên ảnh để tạo ô che nhãn.</span>';
      return;
    }

    this.masks.forEach((m, index) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'occ-chip' + (m.id === this.selectedMaskId ? ' is-selected' : '');
      chip.textContent = m.label ? `#${index + 1}: ${m.label}` : `Ô #${index + 1}`;
      chip.addEventListener('click', () => {
        this.selectedMaskId = m.id;
        this._renderMasks();
        this._renderMaskList();
        this._syncInspector();
      });
      list.appendChild(chip);
    });
  }

  _syncInspector() {
    const selected = this.masks.find((m) => m.id === this.selectedMaskId);
    this.els.labelInput.disabled = !selected;
    this.els.deleteMaskBtn.disabled = !selected;
    this.els.clearMasksBtn.disabled = this.masks.length === 0;
    this.els.labelInput.value = selected ? selected.label || '' : '';
    this.els.selectedMaskHint.textContent = selected
      ? `Đang chọn Ô #${this.masks.findIndex((m) => m.id === selected.id) + 1}`
      : 'Chạm vào một ô che để sửa nhãn hoặc xóa';
  }

  async save() {
    if (!this.imageId) {
      this.callbacks.onToast?.('Vui lòng chọn hoặc dán một hình ảnh trước.', 'error');
      return;
    }
    if (this.masks.length === 0) {
      this.callbacks.onToast?.('Vui lòng vẽ ít nhất 1 ô che trên ảnh.', 'error');
      return;
    }

    const promptText = this.els.promptInput.value.trim() || 'Điền tên phần được đánh dấu trên hình';
    const groupId = this.groupId || generateId('occ');
    const now = Date.now();

    try {
      this.els.saveBtn.disabled = true;

      let existingByMaskId = new Map();
      let cardsToDelete = [];

      if (this.groupId) {
        const existingCards = await getCardsByOcclusionGroup(this.groupId);
        const newMaskIds = new Set(this.masks.map((m) => m.id));
        for (const c of existingCards) {
          if (newMaskIds.has(c.activeMaskId)) {
            existingByMaskId.set(c.activeMaskId, c);
          } else {
            cardsToDelete.push(c.id);
          }
        }
      }

      for (const delId of cardsToDelete) {
        await deleteCard(delId);
      }

      const cardsToSave = this.masks.map((m, idx) => {
        const prev = existingByMaskId.get(m.id);
        return {
          id: prev?.id || generateId('card'),
          deckId: this.deckId,
          type: 'occlusion',
          frontText: promptText,
          backText: m.label || `Vị trí #${idx + 1}`,
          occlusionGroupId: groupId,
          occlusionImageId: this.imageId,
          masks: this.masks,
          activeMaskId: m.id,
          srs: prev?.srs || defaultSrs(now),
          createdAt: prev?.createdAt || now + idx
        };
      });

      await saveCardsBatch(cardsToSave);
      await cleanupUnusedMedia();
      this.close();
      this.callbacks.onSaved?.(cardsToSave.length);
    } catch (err) {
      this.callbacks.onToast?.('Lỗi khi lưu thẻ che nhãn: ' + err.message, 'error');
    } finally {
      this.els.saveBtn.disabled = false;
    }
  }
}
