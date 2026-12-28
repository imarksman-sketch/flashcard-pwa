import {
  getAllFolders,
  saveFolder,
  deleteFolder,
  getAllDecks,
  getDeck,
  saveDeck,
  deleteDeckCascade,
  getAllCards,
  getCardsByDeck,
  getCard,
  saveCard,
  saveCardsBatch,
  deleteCard,
  saveMediaFromBlob,
  getMedia,
  getMediaMap,
  cleanupUnusedMedia,
  exportBackup,
  importBackup,
  getStorageStats,
  seedSampleDataIfEmpty,
  seedBuiltInDecks
} from './db.js';
import { isDue } from './srs.js';
import { OcclusionEditor, renderOcclusionView } from './image-occlusion.js';
import { FlashcardSession, QuizSession } from './study.js';
import { parseBulkText, downloadJson, readJsonFile, formatBytes, todaySlug } from './importer.js';
import { isTtsSupported, extractSpeakableEnglish, speakEnglish, stopSpeech } from './tts.js';

const THEME_KEY = 'flashcard_pwa_theme';

const state = {
  folders: [],
  decks: [],
  allCards: [],
  selectedFolderId: 'all',
  deckSearch: '',
  currentDeckId: null,
  currentDeckCards: [],
  currentMediaMap: new Map(),
  cardSearch: '',
  activeSession: null,
  // Trạng thái form Basic Card
  frontImageId: null,
  backImageId: null,
  // Tệp sao lưu chờ xác nhận
  pendingBackupPayload: null
};

// ==========================================
// Tiện ích giao diện
// ==========================================
function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message, type = 'info') {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

function openLightbox(dataUrl) {
  $('lightboxImg').src = dataUrl;
  $('lightboxModal').hidden = false;
}

function closeLightbox() {
  $('lightboxModal').hidden = true;
  $('lightboxImg').removeAttribute('src');
}

function showView(viewId) {
  ['homeView', 'deckView', 'studyView'].forEach((id) => {
    $(id).hidden = id !== viewId;
  });
}

// ==========================================
// Theme (Sáng / Tối)
// ==========================================
function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  $('themeToggleBtn').textContent = theme === 'dark' ? '☀️' : '🌙';
  localStorage.setItem(THEME_KEY, theme);
}

// ==========================================
// Load & Render Trang chủ
// ==========================================
async function refreshHomeData() {
  const [folders, decks, allCards] = await Promise.all([
    getAllFolders(),
    getAllDecks(),
    getAllCards()
  ]);
  state.folders = folders;
  state.decks = decks;
  state.allCards = allCards;
  renderHomeView();
}

function renderHomeView() {
  const now = Date.now();
  const cardsByDeck = new Map();
  let totalDue = 0;

  for (const c of state.allCards) {
    if (!cardsByDeck.has(c.deckId)) cardsByDeck.set(c.deckId, []);
    cardsByDeck.get(c.deckId).push(c);
    if (isDue(c, now)) totalDue += 1;
  }

  $('homeSummaryStats').textContent = `${state.decks.length} bộ thẻ • ${state.allCards.length} thẻ • ${totalDue} thẻ đến hạn hôm nay`;

  // Render chip thư mục
  const chipsEl = $('folderChips');
  chipsEl.innerHTML = '';

  const addChip = (id, label, color = null) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip' + (state.selectedFolderId === id ? ' is-active' : '');
    if (color) {
      const dot = document.createElement('span');
      dot.className = 'chip-dot';
      dot.style.backgroundColor = color;
      btn.appendChild(dot);
    }
    const span = document.createElement('span');
    span.textContent = label;
    btn.appendChild(span);
    btn.addEventListener('click', () => {
      state.selectedFolderId = id;
      renderHomeView();
    });
    chipsEl.appendChild(btn);
  };

  addChip('all', 'Tất cả');
  for (const f of state.folders) {
    addChip(f.id, f.name, f.color);
  }
  addChip('uncategorized', 'Chưa phân loại');

  const manageBtn = document.createElement('button');
  manageBtn.type = 'button';
  manageBtn.className = 'chip';
  manageBtn.textContent = '📁 Quản lý thư mục';
  manageBtn.addEventListener('click', openFolderModal);
  chipsEl.appendChild(manageBtn);

  // Lọc bộ thẻ
  const q = state.deckSearch.trim().toLowerCase();
  const filteredDecks = state.decks.filter((d) => {
    if (state.selectedFolderId === 'uncategorized' && d.folderId) return false;
    if (
      state.selectedFolderId !== 'all' &&
      state.selectedFolderId !== 'uncategorized' &&
      d.folderId !== state.selectedFolderId
    ) {
      return false;
    }
    if (q) {
      const hay = `${d.name} ${d.description || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const grid = $('deckGrid');
  grid.innerHTML = '';

  if (filteredDecks.length === 0) {
    grid.innerHTML = `
      <div class="empty-state-box" style="grid-column: 1 / -1">
        <p><strong>Chưa có bộ thẻ nào phù hợp.</strong></p>
        <p class="muted-hint">Hãy bấm "+ Tạo bộ thẻ" hoặc "Nhập Quizlet" để bắt đầu học ngay.</p>
      </div>
    `;
    return;
  }

  const folderMap = new Map(state.folders.map((f) => [f.id, f]));

  for (const deck of filteredDecks) {
    const cards = cardsByDeck.get(deck.id) || [];
    const dueCount = cards.filter((c) => isDue(c, now)).length;
    const occCount = cards.filter((c) => c.type === 'occlusion').length;
    const imgCount = cards.filter((c) => c.frontImageId || c.backImageId || c.occlusionImageId).length;
    const folder = deck.folderId ? folderMap.get(deck.folderId) : null;

    const cardEl = document.createElement('article');
    cardEl.className = 'deck-card';
    cardEl.innerHTML = `
      <div class="deck-card-clickable">
        <div class="deck-card-top">
          <span class="folder-pill">
            ${folder ? `<span class="chip-dot" style="background:${escapeHtml(folder.color)}"></span>` : ''}
            ${escapeHtml(folder ? folder.name : 'Chưa phân loại')}
          </span>
          <span class="badge ${dueCount > 0 ? 'badge-warning' : 'badge-success'}">
            ${dueCount > 0 ? `${dueCount} đến hạn` : 'Đã xong hôm nay'}
          </span>
        </div>
        <h3 class="deck-card-title">${escapeHtml(deck.name)}</h3>
        ${deck.description ? `<p class="deck-card-desc">${escapeHtml(deck.description)}</p>` : ''}
        <div class="deck-card-stats">
          ${cards.length} thẻ ${imgCount > 0 ? `• 🖼️ ${imgCount} thẻ ảnh` : ''} ${occCount > 0 ? `(${occCount} che nhãn)` : ''}
        </div>
      </div>
      <div class="deck-card-actions">
        <button type="button" class="btn btn-primary btn-sm deck-quick-study">
          ${dueCount > 0 ? `🧠 Ôn (${dueCount})` : '🃏 Ôn tự do'}
        </button>
        <button type="button" class="btn btn-secondary btn-sm deck-quick-quiz">✅ Trắc nghiệm</button>
      </div>
    `;

    cardEl.querySelector('.deck-card-clickable').addEventListener('click', () => openDeckDetail(deck.id));
    cardEl.querySelector('.deck-quick-study').addEventListener('click', (e) => {
      e.stopPropagation();
      startStudyFromDeck(deck.id, dueCount > 0 ? 'srs' : 'free');
    });
    cardEl.querySelector('.deck-quick-quiz').addEventListener('click', (e) => {
      e.stopPropagation();
      startStudyFromDeck(deck.id, 'quiz');
    });

    grid.appendChild(cardEl);
  }
}

// ==========================================
// Chi tiết Bộ thẻ
// ==========================================
async function openDeckDetail(deckId) {
  const deck = await getDeck(deckId);
  if (!deck) {
    showView('homeView');
    await refreshHomeData();
    return;
  }

  state.currentDeckId = deckId;
  state.cardSearch = '';
  $('cardSearchInput').value = '';

  const cards = await getCardsByDeck(deckId);
  const mediaIds = [];
  for (const c of cards) {
    if (c.frontImageId) mediaIds.push(c.frontImageId);
    if (c.backImageId) mediaIds.push(c.backImageId);
    if (c.occlusionImageId) mediaIds.push(c.occlusionImageId);
  }
  const mediaMap = await getMediaMap(mediaIds);

  state.currentDeckCards = cards;
  state.currentMediaMap = mediaMap;

  const folder = state.folders.find((f) => f.id === deck.folderId);
  $('deckViewFolder').textContent = folder ? folder.name : 'Chưa phân loại';
  $('deckViewTitle').textContent = deck.name;
  $('deckViewDesc').textContent = deck.description || 'Chưa có mô tả cho bộ thẻ này.';

  const now = Date.now();
  const dueCount = cards.filter((c) => isDue(c, now)).length;
  $('deckDueCountBadge').textContent = String(dueCount);

  renderDeckCards();
  showView('deckView');
}

function renderDeckCards() {
  const listEl = $('cardList');
  listEl.innerHTML = '';

  const q = state.cardSearch.trim().toLowerCase();
  const cards = state.currentDeckCards.filter((c) => {
    if (!q) return true;
    const activeMask = (c.masks || []).find((m) => m.id === c.activeMaskId);
    const hay = `${c.frontText || ''} ${c.backText || ''} ${activeMask?.label || ''}`.toLowerCase();
    return hay.includes(q);
  });

  if (cards.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state-box">
        <p><strong>${state.currentDeckCards.length === 0 ? 'Bộ thẻ này chưa có thẻ nào.' : 'Không tìm thấy thẻ phù hợp.'}</strong></p>
        <p class="muted-hint">Bấm "+ Thêm thẻ chữ/ảnh", "🖼️ Che nhãn ảnh" hoặc "📋 Nhập từ Quizlet" ở phía trên.</p>
      </div>
    `;
    return;
  }

  const now = Date.now();

  for (const card of cards) {
    const row = document.createElement('div');
    row.className = 'card-row';
    const due = isDue(card, now);

    if (card.type === 'occlusion') {
      const media = state.currentMediaMap.get(card.occlusionImageId);
      const maskIdx = (card.masks || []).findIndex((m) => m.id === card.activeMaskId);
      const activeMask = maskIdx >= 0 ? card.masks[maskIdx] : null;

      row.innerHTML = `
        <div class="card-row-col">
          ${
            media
              ? `<img src="${media.dataUrl}" class="card-thumb" alt="Ảnh che nhãn" />`
              : ''
          }
          <div>
            <span class="badge badge-info">Che nhãn #${maskIdx + 1}/${(card.masks || []).length}</span>
            <div class="card-row-text" style="margin-top:4px">${escapeHtml(card.frontText || 'Che nhãn trên ảnh')}</div>
          </div>
        </div>
        <div class="card-row-col">
          <div class="card-row-text"><strong>Đáp án:</strong> ${escapeHtml(activeMask?.label || card.backText || '(Mở trên ảnh)')}</div>
        </div>
        <div class="card-row-meta">
          <span class="badge ${due ? 'badge-warning' : 'badge-success'}">${due ? 'Đến hạn' : 'Đã ôn'}</span>
          <div class="card-row-btns">
            <button type="button" class="btn btn-ghost btn-xs edit-occ-btn" title="Sửa nhóm che nhãn">✏️ Sửa ảnh</button>
            <button type="button" class="btn btn-danger-ghost btn-xs del-card-btn" title="Xóa thẻ">🗑️</button>
          </div>
        </div>
      `;

      const thumb = row.querySelector('.card-thumb');
      if (thumb && media) {
        thumb.addEventListener('click', () => openLightbox(media.dataUrl));
      }
      row.querySelector('.edit-occ-btn').addEventListener('click', () => {
        occlusionEditor.open({ deckId: state.currentDeckId, groupId: card.occlusionGroupId });
      });
      row.querySelector('.del-card-btn').addEventListener('click', async () => {
        if (!confirm('Xóa thẻ che nhãn này?')) return;
        await deleteCard(card.id);
        await openDeckDetail(state.currentDeckId);
        await refreshHomeData();
      });
    } else {
      const fMedia = card.frontImageId ? state.currentMediaMap.get(card.frontImageId) : null;
      const bMedia = card.backImageId ? state.currentMediaMap.get(card.backImageId) : null;
      const backSpeech = extractSpeakableEnglish(card.backText);
      const speech = backSpeech.term ? backSpeech : extractSpeakableEnglish(card.frontText);
      const showSpeakBtn = isTtsSupported() && Boolean(speech.term);

      row.innerHTML = `
        <div class="card-row-col">
          ${fMedia ? `<img src="${fMedia.dataUrl}" class="card-thumb f-thumb" alt="Ảnh mặt trước" />` : ''}
          <div class="card-row-text">${escapeHtml(card.frontText || (fMedia ? '(Chỉ có hình ảnh)' : '(Trống)'))}</div>
        </div>
        <div class="card-row-col">
          ${bMedia ? `<img src="${bMedia.dataUrl}" class="card-thumb b-thumb" alt="Ảnh mặt sau" />` : ''}
          <div class="card-row-text">${escapeHtml(card.backText || (bMedia ? '(Chỉ có hình ảnh)' : '(Trống)'))}</div>
        </div>
        <div class="card-row-meta">
          <span class="badge ${due ? 'badge-warning' : 'badge-success'}">${due ? 'Đến hạn' : 'Đã ôn'}</span>
          <div class="card-row-btns">
            ${
              showSpeakBtn
                ? `<button type="button" class="btn btn-ghost btn-xs tts-btn speak-card-btn" title="Nghe phát âm tiếng Anh">🔊</button>`
                : ''
            }
            <button type="button" class="btn btn-ghost btn-xs edit-card-btn">✏️ Sửa</button>
            <button type="button" class="btn btn-danger-ghost btn-xs del-card-btn">🗑️</button>
          </div>
        </div>
      `;

      const speakBtn = row.querySelector('.speak-card-btn');
      if (speakBtn) {
        speakBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          listEl.querySelectorAll('.tts-btn.is-speaking').forEach((b) => b.classList.remove('is-speaking'));
          speakEnglish(speech.term, {
            onStart: () => speakBtn.classList.add('is-speaking'),
            onEnd: () => speakBtn.classList.remove('is-speaking')
          });
        });
      }

      const ft = row.querySelector('.f-thumb');
      if (ft && fMedia) ft.addEventListener('click', () => openLightbox(fMedia.dataUrl));
      const bt = row.querySelector('.b-thumb');
      if (bt && bMedia) bt.addEventListener('click', () => openLightbox(bMedia.dataUrl));

      row.querySelector('.edit-card-btn').addEventListener('click', () => openCardModal(card));
      row.querySelector('.del-card-btn').addEventListener('click', async () => {
        if (!confirm('Xóa thẻ này?')) return;
        await deleteCard(card.id);
        await openDeckDetail(state.currentDeckId);
        await refreshHomeData();
      });
    }

    listEl.appendChild(row);
  }
}

// ==========================================
// Chế độ Học (Flashcard SRS / Free / Quiz)
// ==========================================
async function startStudyFromDeck(deckId, mode) {
  const [deck, cards] = await Promise.all([getDeck(deckId), getCardsByDeck(deckId)]);
  if (!deck) return;

  if (cards.length === 0) {
    showToast('Bộ thẻ chưa có thẻ nào. Hãy thêm thẻ trước khi học!', 'error');
    await openDeckDetail(deckId);
    return;
  }

  let effectiveMode = mode;
  if (effectiveMode === 'srs') {
    const dueCards = cards.filter((c) => isDue(c));
    if (dueCards.length === 0) {
      if (confirm('Tất cả thẻ trong bộ này đã ôn xong hôm nay! Bạn có muốn chuyển sang chế độ Ôn tự do toàn bộ thẻ không?')) {
        effectiveMode = 'free';
      } else {
        return;
      }
    }
  }

  const mediaIds = [];
  for (const c of cards) {
    if (c.frontImageId) mediaIds.push(c.frontImageId);
    if (c.backImageId) mediaIds.push(c.backImageId);
    if (c.occlusionImageId) mediaIds.push(c.occlusionImageId);
  }
  const mediaMap = await getMediaMap(mediaIds);

  if (state.activeSession) {
    state.activeSession.destroy?.();
    state.activeSession = null;
  }

  state.currentDeckId = deckId;
  showView('studyView');

  const onExit = async () => {
    state.activeSession = null;
    await refreshHomeData();
    await openDeckDetail(deckId);
  };

  if (effectiveMode === 'quiz') {
    state.activeSession = new QuizSession($('studyView'), {
      deck,
      cards,
      mediaMap,
      onExit,
      onZoom: openLightbox
    });
  } else {
    state.activeSession = new FlashcardSession($('studyView'), {
      deck,
      cards,
      mediaMap,
      mode: effectiveMode,
      onSaveCard: async (updatedCard) => {
        await saveCard(updatedCard);
      },
      onExit,
      onZoom: openLightbox
    });
  }
}

// ==========================================
// Modal: Tạo / Sửa Bộ thẻ & Thư mục
// ==========================================
function populateFolderSelect(selectEl, selectedId = '') {
  selectEl.innerHTML = '<option value="">-- Chưa phân loại --</option>';
  for (const f of state.folders) {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = f.name;
    if (f.id === selectedId) opt.selected = true;
    selectEl.appendChild(opt);
  }
}

function openDeckModal(deck = null) {
  $('deckFormId').value = deck ? deck.id : '';
  $('deckModalTitle').textContent = deck ? 'Sửa thông tin bộ thẻ' : 'Tạo bộ thẻ mới';
  $('deckNameInput').value = deck ? deck.name : '';
  $('deckDescInput').value = deck ? deck.description || '' : '';
  const defaultFolder =
    deck?.folderId || (state.selectedFolderId !== 'all' && state.selectedFolderId !== 'uncategorized' ? state.selectedFolderId : '');
  populateFolderSelect($('deckFolderSelect'), defaultFolder);
  $('deckModal').hidden = false;
  setTimeout(() => $('deckNameInput').focus(), 50);
}

function openFolderModal() {
  renderFolderManageList();
  $('folderModal').hidden = false;
}

function renderFolderManageList() {
  const list = $('folderManageList');
  list.innerHTML = '';
  if (state.folders.length === 0) {
    list.innerHTML = '<p class="muted-hint">Chưa có thư mục nào.</p>';
    return;
  }
  for (const f of state.folders) {
    const item = document.createElement('div');
    item.className = 'folder-manage-item';
    item.innerHTML = `
      <span class="folder-manage-name">
        <span class="chip-dot" style="background:${escapeHtml(f.color)}"></span>
        ${escapeHtml(f.name)}
      </span>
      <button type="button" class="btn btn-danger-ghost btn-xs">Xóa</button>
    `;
    item.querySelector('button').addEventListener('click', async () => {
      if (!confirm(`Xóa thư mục "${f.name}"? Các bộ thẻ bên trong vẫn được giữ nguyên.`)) return;
      await deleteFolder(f.id);
      if (state.selectedFolderId === f.id) state.selectedFolderId = 'all';
      await refreshHomeData();
      renderFolderManageList();
      showToast('Đã xóa thư mục');
    });
    list.appendChild(item);
  }
}

// ==========================================
// Modal: Thêm / Sửa Basic Card + Ảnh
// ==========================================
async function openCardModal(card = null) {
  $('cardFormId').value = card ? card.id : '';
  $('cardModalTitle').textContent = card ? 'Sửa thẻ ghi nhớ' : 'Thêm thẻ mới';
  $('cardFrontText').value = card ? card.frontText || '' : '';
  $('cardBackText').value = card ? card.backText || '' : '';
  state.frontImageId = card ? card.frontImageId || null : null;
  state.backImageId = card ? card.backImageId || null : null;
  $('saveAndNextCardBtn').hidden = Boolean(card);

  await syncCardModalImagePreview('front');
  await syncCardModalImagePreview('back');

  $('cardModal').hidden = false;
  setTimeout(() => $('cardFrontText').focus(), 50);
}

async function syncCardModalImagePreview(side) {
  const imgId = side === 'front' ? state.frontImageId : state.backImageId;
  const previewBox = $(side === 'front' ? 'frontImgPreview' : 'backImgPreview');
  const previewImg = $(side === 'front' ? 'frontImgPreviewEl' : 'backImgPreviewEl');
  const removeBtn = $(side === 'front' ? 'removeFrontImgBtn' : 'removeBackImgBtn');

  if (!imgId) {
    previewBox.hidden = true;
    removeBtn.hidden = true;
    previewImg.removeAttribute('src');
    return;
  }
  const media = await getMedia(imgId);
  if (media) {
    previewImg.src = media.dataUrl;
    previewBox.hidden = false;
    removeBtn.hidden = false;
  }
}

async function handleCardImageBlob(side, blob) {
  try {
    const media = await saveMediaFromBlob(blob);
    if (side === 'front') state.frontImageId = media.id;
    else state.backImageId = media.id;
    await syncCardModalImagePreview(side);
    showToast(`Đã thêm ảnh mặt ${side === 'front' ? 'trước' : 'sau'}`, 'success');
  } catch (err) {
    showToast('Không thể xử lý ảnh: ' + err.message, 'error');
  }
}

// ==========================================
// Modal: Nhập nhanh từ Quizlet / Excel
// ==========================================
function openImportModal(preselectDeckId = null) {
  const select = $('importTargetDeck');
  select.innerHTML = '';
  const newOpt = document.createElement('option');
  newOpt.value = '__new__';
  newOpt.textContent = '+ Tạo bộ thẻ mới...';
  select.appendChild(newOpt);

  for (const d of state.decks) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = d.name;
    if (preselectDeckId && d.id === preselectDeckId) opt.selected = true;
    select.appendChild(opt);
  }

  if (!preselectDeckId && state.decks.length > 0) {
    select.value = state.decks[0].id;
  } else if (state.decks.length === 0) {
    select.value = '__new__';
  }

  $('importNewDeckNameWrap').hidden = select.value !== '__new__';
  $('importNewDeckName').value = '';
  $('importRawTextarea').value = '';
  updateImportPreview();
  $('importModal').hidden = false;
}

function updateImportPreview() {
  const raw = $('importRawTextarea').value;
  const termSep = $('importTermSep').value;
  const cardSep = $('importCardSep').value;
  const customTerm = $('importTermSepCustom').value;
  const customCard = $('importCardSepCustom').value;

  const { items, skipped } = parseBulkText(raw, termSep, cardSep, customTerm, customCard);

  $('importPreviewCount').textContent =
    skipped > 0 ? `${items.length} thẻ hợp lệ (${skipped} dòng bỏ qua)` : `${items.length} thẻ hợp lệ`;
  $('confirmImportBtn').disabled = items.length === 0;

  const list = $('importPreviewList');
  list.innerHTML = '';
  if (items.length === 0) {
    list.innerHTML = '<div class="muted-hint">Dán nội dung ở trên để xem trước thẻ...</div>';
    return items;
  }

  items.slice(0, 20).forEach((it) => {
    const row = document.createElement('div');
    row.className = 'import-preview-item';
    row.innerHTML = `
      <div><strong>${escapeHtml(it.frontText)}</strong></div>
      <div>${escapeHtml(it.backText)}</div>
    `;
    list.appendChild(row);
  });

  if (items.length > 20) {
    const more = document.createElement('div');
    more.className = 'muted-hint';
    more.textContent = `... và ${items.length - 20} thẻ khác.`;
    list.appendChild(more);
  }

  return items;
}

// ==========================================
// Modal: Sao lưu & Khôi phục JSON
// ==========================================
async function openBackupModal() {
  state.pendingBackupPayload = null;
  $('backupImportConfirmBox').hidden = true;
  $('importBackupFileInput').value = '';

  const stats = await getStorageStats();
  $('backupStorageStats').innerHTML = `
    <strong>Dữ liệu hiện có trên máy:</strong><br/>
    ${stats.folders} thư mục • ${stats.decks} bộ thẻ • ${stats.cards} thẻ • ${stats.media} ảnh (${formatBytes(stats.totalBytes)})
  `;
  $('backupModal').hidden = false;
}

// ==========================================
// Khởi tạo Image Occlusion Editor
// ==========================================
let occlusionEditor = null;

function initOcclusionEditor() {
  occlusionEditor = new OcclusionEditor(
    {
      modal: $('occlusionModal'),
      fileInput: $('occFileInput'),
      canvasOverlay: $('occCanvasOverlay'),
      stageImg: $('occStageImg'),
      editorStageWrap: $('occStageWrap'),
      emptyState: $('occEmptyState'),
      toolsPanel: $('occToolsPanel'),
      promptInput: $('occPromptInput'),
      labelInput: $('occLabelInput'),
      selectedMaskHint: $('occSelectedMaskHint'),
      maskCountBadge: $('occMaskCountBadge'),
      maskList: $('occMaskList'),
      deleteMaskBtn: $('occDeleteMaskBtn'),
      clearMasksBtn: $('occClearMasksBtn'),
      saveBtn: $('occSaveBtn'),
      closeBtns: [$('occCloseBtn'), $('occCancelBtn')],
      pasteZone: $('occEmptyState')
    },
    {
      onToast: showToast,
      onSaved: async (count) => {
        showToast(`Đã lưu ${count} thẻ che nhãn ảnh!`, 'success');
        await refreshHomeData();
        if (state.currentDeckId) {
          await openDeckDetail(state.currentDeckId);
        }
      }
    }
  );

  // Nút chọn ảnh phụ trong vùng Empty State
  $('occFileInputSecondary').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await occlusionEditor.loadBlob(file);
    e.target.value = '';
  });
}

// ==========================================
// Gắn tất cả sự kiện chính
// ==========================================
function bindEvents() {
  $('brandHomeBtn').addEventListener('click', async () => {
    if (state.activeSession) {
      state.activeSession.destroy?.();
      state.activeSession = null;
    }
    state.currentDeckId = null;
    showView('homeView');
    await refreshHomeData();
  });

  $('themeToggleBtn').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  $('deckSearchInput').addEventListener('input', (e) => {
    state.deckSearch = e.target.value;
    renderHomeView();
  });

  $('cardSearchInput').addEventListener('input', (e) => {
    state.cardSearch = e.target.value;
    renderDeckCards();
  });

  $('newDeckBtn').addEventListener('click', () => openDeckModal(null));
  $('headerImportBtn').addEventListener('click', () => openImportModal(state.currentDeckId));
  $('headerBackupBtn').addEventListener('click', openBackupModal);

  // Đóng modal chung
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modalId = btn.dataset.closeModal;
      $(modalId).hidden = true;
      if (modalId === 'cardModal') {
        cleanupUnusedMedia().catch(() => {});
      }
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop && backdrop.id !== 'occlusionModal') {
        backdrop.hidden = true;
        if (backdrop.id === 'cardModal') {
          cleanupUnusedMedia().catch(() => {});
        }
      }
    });
  });

  // Form Bộ thẻ
  $('deckForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('deckFormId').value || undefined;
    const name = $('deckNameInput').value.trim();
    if (!name) return;

    const existing = id ? await getDeck(id) : null;
    const saved = await saveDeck({
      ...(existing || {}),
      id,
      name,
      folderId: $('deckFolderSelect').value || null,
      description: $('deckDescInput').value.trim()
    });

    $('deckModal').hidden = true;
    showToast(id ? 'Đã cập nhật bộ thẻ' : 'Đã tạo bộ thẻ mới', 'success');
    await refreshHomeData();
    if (id && state.currentDeckId === id) {
      await openDeckDetail(id);
    } else if (!id) {
      await openDeckDetail(saved.id);
    }
  });

  // Form Thư mục
  $('folderForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('newFolderNameInput').value.trim();
    if (!name) return;
    await saveFolder({
      name,
      color: $('newFolderColorInput').value || '#4F46E5'
    });
    $('newFolderNameInput').value = '';
    await refreshHomeData();
    renderFolderManageList();
    showToast('Đã tạo thư mục mới', 'success');
  });

  // Nút trong Deck Detail
  $('backToHomeBtn').addEventListener('click', async () => {
    stopSpeech();
    state.currentDeckId = null;
    showView('homeView');
    await refreshHomeData();
  });

  $('editDeckBtn').addEventListener('click', async () => {
    const deck = await getDeck(state.currentDeckId);
    if (deck) openDeckModal(deck);
  });

  $('exportDeckBtn').addEventListener('click', async () => {
    if (!state.currentDeckId) return;
    const backup = await exportBackup(state.currentDeckId);
    const deck = await getDeck(state.currentDeckId);
    const slug = (deck?.name || 'bo-the').toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
    downloadJson(backup, `flashcard-${slug || 'deck'}-${todaySlug()}.json`);
    showToast('Đã xuất bộ thẻ (.json)', 'success');
  });

  $('deleteDeckBtn').addEventListener('click', async () => {
    const deck = await getDeck(state.currentDeckId);
    if (!deck) return;
    if (!confirm(`Xóa vĩnh viễn bộ thẻ "${deck.name}" cùng toàn bộ thẻ và ảnh bên trong?`)) return;
    await deleteDeckCascade(deck.id);
    state.currentDeckId = null;
    showView('homeView');
    await refreshHomeData();
    showToast('Đã xóa bộ thẻ');
  });

  $('studySrsBtn').addEventListener('click', () => startStudyFromDeck(state.currentDeckId, 'srs'));
  $('studyFreeBtn').addEventListener('click', () => startStudyFromDeck(state.currentDeckId, 'free'));
  $('studyQuizBtn').addEventListener('click', () => startStudyFromDeck(state.currentDeckId, 'quiz'));

  $('addBasicCardBtn').addEventListener('click', () => openCardModal(null));
  $('addOcclusionBtn').addEventListener('click', () => {
    occlusionEditor.open({ deckId: state.currentDeckId, groupId: null });
  });
  $('deckImportBtn').addEventListener('click', () => openImportModal(state.currentDeckId));

  // Basic Card Modal — ảnh & paste
  $('frontImageInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await handleCardImageBlob('front', file);
    e.target.value = '';
  });

  $('backImageInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await handleCardImageBlob('back', file);
    e.target.value = '';
  });

  $('removeFrontImgBtn').addEventListener('click', () => {
    state.frontImageId = null;
    syncCardModalImagePreview('front');
  });

  $('removeBackImgBtn').addEventListener('click', () => {
    state.backImageId = null;
    syncCardModalImagePreview('back');
  });

  document.addEventListener('paste', async (e) => {
    if ($('cardModal').hidden) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const blob = item.getAsFile();
        const side = document.querySelector('input[name="pasteSide"]:checked')?.value || 'front';
        if (blob) await handleCardImageBlob(side, blob);
        break;
      }
    }
  });

  let saveAndContinue = false;
  $('saveAndNextCardBtn').addEventListener('click', () => {
    saveAndContinue = true;
  });
  $('saveCardBtn').addEventListener('click', () => {
    saveAndContinue = false;
  });

  $('cardForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const frontText = $('cardFrontText').value.trim();
    const backText = $('cardBackText').value.trim();

    if (!frontText && !backText && !state.frontImageId && !state.backImageId) {
      showToast('Vui lòng nhập nội dung hoặc thêm ảnh cho thẻ.', 'error');
      return;
    }

    const cardId = $('cardFormId').value || undefined;
    const existing = cardId ? await getCard(cardId) : null;

    await saveCard({
      ...(existing || {}),
      id: cardId,
      deckId: state.currentDeckId,
      type: 'basic',
      frontText,
      backText,
      frontImageId: state.frontImageId,
      backImageId: state.backImageId
    });
    await cleanupUnusedMedia();

    await refreshHomeData();
    await openDeckDetail(state.currentDeckId);

    if (saveAndContinue && !cardId) {
      $('cardFrontText').value = '';
      $('cardBackText').value = '';
      state.frontImageId = null;
      state.backImageId = null;
      await syncCardModalImagePreview('front');
      await syncCardModalImagePreview('back');
      $('cardFrontText').focus();
      showToast('Đã lưu! Mời nhập thẻ tiếp theo.', 'success');
    } else {
      $('cardModal').hidden = true;
      showToast(cardId ? 'Đã cập nhật thẻ' : 'Đã thêm thẻ mới', 'success');
    }
  });

  // Import Quizlet / Excel Modal
  $('importTargetDeck').addEventListener('change', (e) => {
    $('importNewDeckNameWrap').hidden = e.target.value !== '__new__';
  });
  $('importTermSep').addEventListener('change', (e) => {
    $('importTermSepCustom').hidden = e.target.value !== 'custom';
    updateImportPreview();
  });
  $('importCardSep').addEventListener('change', (e) => {
    $('importCardSepCustom').hidden = e.target.value !== 'custom';
    updateImportPreview();
  });
  $('importTermSepCustom').addEventListener('input', updateImportPreview);
  $('importCardSepCustom').addEventListener('input', updateImportPreview);
  $('importRawTextarea').addEventListener('input', updateImportPreview);

  $('confirmImportBtn').addEventListener('click', async () => {
    const items = updateImportPreview();
    if (!items || items.length === 0) return;

    let targetDeckId = $('importTargetDeck').value;
    if (targetDeckId === '__new__') {
      const name = $('importNewDeckName').value.trim() || `Bộ thẻ nhập (${todaySlug()})`;
      const newDeck = await saveDeck({ name });
      targetDeckId = newDeck.id;
    }

    await saveCardsBatch(
      items.map((it) => ({
        deckId: targetDeckId,
        type: 'basic',
        frontText: it.frontText,
        backText: it.backText
      }))
    );

    $('importModal').hidden = true;
    showToast(`Đã nhập thành công ${items.length} thẻ!`, 'success');
    await refreshHomeData();
    await openDeckDetail(targetDeckId);
  });

  // Backup Export / Import Modal
  $('exportAllBackupBtn').addEventListener('click', async () => {
    const backup = await exportBackup(null);
    downloadJson(backup, `flashcard-backup-${todaySlug()}.json`);
    showToast('Đã tải xuống tệp sao lưu (.json)', 'success');
  });

  $('importBackupFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = await readJsonFile(file);
      state.pendingBackupPayload = payload;
      $('backupImportSummary').textContent = `Tìm thấy ${payload.decks.length} bộ thẻ, ${payload.cards.length} thẻ và ${(payload.media || []).length} hình ảnh.`;
      $('backupImportConfirmBox').hidden = false;
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('backupMergeBtn').addEventListener('click', async () => {
    if (!state.pendingBackupPayload) return;
    const res = await importBackup(state.pendingBackupPayload, 'merge');
    $('backupModal').hidden = true;
    showToast(`Đã gộp thêm ${res.decks} bộ thẻ & ${res.cards} thẻ!`, 'success');
    await refreshHomeData();
    if (state.currentDeckId) await openDeckDetail(state.currentDeckId);
  });

  $('backupReplaceBtn').addEventListener('click', async () => {
    if (!state.pendingBackupPayload) return;
    if (!confirm('Thao tác này sẽ XÓA TOÀN BỘ dữ liệu hiện tại trên máy này và thay bằng tệp sao lưu. Tiếp tục?')) return;
    const res = await importBackup(state.pendingBackupPayload, 'replace');
    $('backupModal').hidden = true;
    state.currentDeckId = null;
    showView('homeView');
    await refreshHomeData();
    showToast(`Đã khôi phục ${res.decks} bộ thẻ & ${res.cards} thẻ!`, 'success');
  });

  // Lightbox
  $('lightboxCloseBtn').addEventListener('click', closeLightbox);
  $('lightboxModal').addEventListener('click', (e) => {
    if (e.target === $('lightboxModal')) closeLightbox();
  });
}

// ==========================================
// Đăng ký Service Worker (PWA Offline)
// ==========================================
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Không thể đăng ký Service Worker:', err);
      });
    });
  }
}

// ==========================================
// Khởi chạy ứng dụng
// ==========================================
async function boot() {
  initTheme();
  initOcclusionEditor();
  bindEvents();
  registerServiceWorker();

  try {
    await seedSampleDataIfEmpty();
    await seedBuiltInDecks();
    await refreshHomeData();
  } catch (err) {
    console.error(err);
    showToast('Lỗi khởi tạo cơ sở dữ liệu: ' + err.message, 'error');
  }
}

boot();
