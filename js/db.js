import { defaultSrs } from './srs.js';

const DB_NAME = 'FlashcardPWA_DB';
const DB_VERSION = 1;
const SEED_FLAG_KEY = 'flashcard_pwa_seeded_v2';

let dbPromise = null;

export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('decks')) {
        const deckStore = db.createObjectStore('decks', { keyPath: 'id' });
        deckStore.createIndex('folderId', 'folderId', { unique: false });
      }
      if (!db.objectStoreNames.contains('cards')) {
        const cardStore = db.createObjectStore('cards', { keyPath: 'id' });
        cardStore.createIndex('deckId', 'deckId', { unique: false });
        cardStore.createIndex('occlusionGroupId', 'occlusionGroupId', { unique: false });
      }
      if (!db.objectStoreNames.contains('media')) {
        db.createObjectStore('media', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAll(storeName) {
  const db = await openDB();
  const tx = db.transaction(storeName, 'readonly');
  return txRequest(tx.objectStore(storeName).getAll());
}

async function getById(storeName, id) {
  if (!id) return null;
  const db = await openDB();
  const tx = db.transaction(storeName, 'readonly');
  return txRequest(tx.objectStore(storeName).get(id));
}

async function putItem(storeName, item) {
  const db = await openDB();
  const tx = db.transaction(storeName, 'readwrite');
  await txRequest(tx.objectStore(storeName).put(item));
  return item;
}

async function deleteItem(storeName, id) {
  if (!id) return;
  const db = await openDB();
  const tx = db.transaction(storeName, 'readwrite');
  await txRequest(tx.objectStore(storeName).delete(id));
}

// ==========================================
// Folders CRUD
// ==========================================
export async function getAllFolders() {
  const list = await getAll('folders');
  return list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function saveFolder(folder) {
  const now = Date.now();
  const item = {
    id: folder.id || generateId('fld'),
    name: (folder.name || 'Thư mục mới').trim(),
    color: folder.color || '#4F46E5',
    createdAt: folder.createdAt || now
  };
  return putItem('folders', item);
}

export async function deleteFolder(folderId) {
  // Chuyển các bộ thẻ trong thư mục này về "Không phân loại" (folderId: null)
  const decks = await getAllDecks();
  for (const deck of decks) {
    if (deck.folderId === folderId) {
      await saveDeck({ ...deck, folderId: null });
    }
  }
  await deleteItem('folders', folderId);
}

// ==========================================
// Decks CRUD
// ==========================================
export async function getAllDecks() {
  const list = await getAll('decks');
  return list.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

export async function getDeck(deckId) {
  return getById('decks', deckId);
}

export async function saveDeck(deck) {
  const now = Date.now();
  const item = {
    id: deck.id || generateId('deck'),
    folderId: deck.folderId || null,
    name: (deck.name || 'Bộ thẻ mới').trim(),
    description: (deck.description || '').trim(),
    createdAt: deck.createdAt || now,
    updatedAt: now
  };
  return putItem('decks', item);
}

export async function deleteDeckCascade(deckId) {
  const cards = await getCardsByDeck(deckId);
  const db = await openDB();
  const tx = db.transaction(['decks', 'cards'], 'readwrite');
  const cardStore = tx.objectStore('cards');
  for (const card of cards) {
    cardStore.delete(card.id);
  }
  tx.objectStore('decks').delete(deckId);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  await cleanupUnusedMedia();
}

// ==========================================
// Cards CRUD
// ==========================================
export async function getAllCards() {
  return getAll('cards');
}

export async function getCardsByDeck(deckId) {
  const db = await openDB();
  const tx = db.transaction('cards', 'readonly');
  const index = tx.objectStore('cards').index('deckId');
  const cards = await txRequest(index.getAll(deckId));
  return cards.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function getCard(cardId) {
  return getById('cards', cardId);
}

export async function saveCard(card) {
  const now = Date.now();
  const item = {
    id: card.id || generateId('card'),
    deckId: card.deckId,
    type: card.type || 'basic',
    frontText: card.frontText || '',
    backText: card.backText || '',
    frontImageId: card.frontImageId || null,
    backImageId: card.backImageId || null,
    occlusionGroupId: card.occlusionGroupId || null,
    occlusionImageId: card.occlusionImageId || null,
    masks: Array.isArray(card.masks) ? card.masks : [],
    activeMaskId: card.activeMaskId || null,
    srs: card.srs || defaultSrs(now),
    createdAt: card.createdAt || now,
    updatedAt: now
  };
  await putItem('cards', item);
  // Cập nhật updatedAt của bộ thẻ
  if (item.deckId) {
    const deck = await getDeck(item.deckId);
    if (deck) {
      await putItem('decks', { ...deck, updatedAt: now });
    }
  }
  return item;
}

export async function saveCardsBatch(cards) {
  const now = Date.now();
  const db = await openDB();
  const tx = db.transaction('cards', 'readwrite');
  const store = tx.objectStore('cards');
  const saved = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const item = {
      id: c.id || generateId('card'),
      deckId: c.deckId,
      type: c.type || 'basic',
      frontText: c.frontText || '',
      backText: c.backText || '',
      frontImageId: c.frontImageId || null,
      backImageId: c.backImageId || null,
      occlusionGroupId: c.occlusionGroupId || null,
      occlusionImageId: c.occlusionImageId || null,
      masks: Array.isArray(c.masks) ? c.masks : [],
      activeMaskId: c.activeMaskId || null,
      srs: c.srs || defaultSrs(now),
      createdAt: c.createdAt || now + i,
      updatedAt: now
    };
    store.put(item);
    saved.push(item);
  }
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });

  const deckIds = [...new Set(saved.map((c) => c.deckId).filter(Boolean))];
  for (const deckId of deckIds) {
    const deck = await getDeck(deckId);
    if (deck) await putItem('decks', { ...deck, updatedAt: now });
  }
  return saved;
}

export async function deleteCard(cardId) {
  await deleteItem('cards', cardId);
  await cleanupUnusedMedia();
}

export async function deleteOcclusionGroup(groupId) {
  if (!groupId) return;
  const db = await openDB();
  const tx = db.transaction('cards', 'readwrite');
  const store = tx.objectStore('cards');
  const idx = store.index('occlusionGroupId');
  const cards = await txRequest(idx.getAll(groupId));
  for (const card of cards) {
    store.delete(card.id);
  }
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  await cleanupUnusedMedia();
}

export async function getCardsByOcclusionGroup(groupId) {
  if (!groupId) return [];
  const db = await openDB();
  const tx = db.transaction('cards', 'readonly');
  const idx = tx.objectStore('cards').index('occlusionGroupId');
  return txRequest(idx.getAll(groupId));
}

// ==========================================
// Media & Image Compression
// ==========================================
export function compressImage(blob, maxDim = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        // Phủ nền trắng để PNG trong suốt không bị nền đen khi nén JPEG
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        const mimeType = 'image/jpeg';
        const dataUrl = canvas.toDataURL(mimeType, quality);
        const size = Math.round((dataUrl.length * 3) / 4);
        URL.revokeObjectURL(url);
        resolve({
          dataUrl,
          mimeType,
          width: canvas.width,
          height: canvas.height,
          size
        });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error('Không thể đọc tệp ảnh'));
    };
    img.src = url;
  });
}

export async function saveMediaFromBlob(blob) {
  const compressed = await compressImage(blob, 1600, 0.82);
  const item = {
    id: generateId('img'),
    ...compressed,
    createdAt: Date.now()
  };
  await putItem('media', item);
  return item;
}

export async function saveMediaDirect(mediaObj) {
  const item = {
    id: mediaObj.id || generateId('img'),
    dataUrl: mediaObj.dataUrl,
    mimeType: mediaObj.mimeType || 'image/jpeg',
    width: mediaObj.width || 0,
    height: mediaObj.height || 0,
    size: mediaObj.size || Math.round(((mediaObj.dataUrl || '').length * 3) / 4),
    createdAt: mediaObj.createdAt || Date.now()
  };
  await putItem('media', item);
  return item;
}

export async function getMedia(id) {
  return getById('media', id);
}

export async function getMediaMap(ids) {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const map = new Map();
  if (uniqueIds.length === 0) return map;
  const db = await openDB();
  const tx = db.transaction('media', 'readonly');
  const store = tx.objectStore('media');
  await Promise.all(
    uniqueIds.map(async (id) => {
      const item = await txRequest(store.get(id));
      if (item) map.set(id, item);
    })
  );
  return map;
}

export async function cleanupUnusedMedia() {
  const [cards, mediaList] = await Promise.all([getAllCards(), getAll('media')]);
  const usedIds = new Set();
  for (const c of cards) {
    if (c.frontImageId) usedIds.add(c.frontImageId);
    if (c.backImageId) usedIds.add(c.backImageId);
    if (c.occlusionImageId) usedIds.add(c.occlusionImageId);
  }
  const unused = mediaList.filter((m) => !usedIds.has(m.id));
  if (unused.length === 0) return;
  const db = await openDB();
  const tx = db.transaction('media', 'readwrite');
  const store = tx.objectStore('media');
  for (const m of unused) {
    store.delete(m.id);
  }
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

// ==========================================
// Backup Export / Import
// ==========================================
export async function exportBackup(deckId = null) {
  const [allFolders, allDecks, allCards, allMedia] = await Promise.all([
    getAllFolders(),
    getAllDecks(),
    getAllCards(),
    getAll('media')
  ]);

  let decks = allDecks;
  let cards = allCards;
  let folders = allFolders;

  if (deckId) {
    decks = allDecks.filter((d) => d.id === deckId);
    cards = allCards.filter((c) => c.deckId === deckId);
    const folderIds = new Set(decks.map((d) => d.folderId).filter(Boolean));
    folders = allFolders.filter((f) => folderIds.has(f.id));
  }

  const usedMediaIds = new Set();
  for (const c of cards) {
    if (c.frontImageId) usedMediaIds.add(c.frontImageId);
    if (c.backImageId) usedMediaIds.add(c.backImageId);
    if (c.occlusionImageId) usedMediaIds.add(c.occlusionImageId);
  }
  const media = allMedia.filter((m) => usedMediaIds.has(m.id));

  return {
    app: 'FlashCardPWA',
    version: 1,
    exportedAt: new Date().toISOString(),
    scope: deckId ? 'deck' : 'full',
    folders,
    decks,
    cards,
    media
  };
}

export async function importBackup(payload, mode = 'merge') {
  if (!payload || !Array.isArray(payload.decks) || !Array.isArray(payload.cards)) {
    throw new Error('Tệp sao lưu không hợp lệ hoặc thiếu dữ liệu thẻ.');
  }

  const folders = Array.isArray(payload.folders) ? payload.folders : [];
  const decks = payload.decks;
  const cards = payload.cards;
  const media = Array.isArray(payload.media) ? payload.media : [];

  const db = await openDB();

  let existingDecks, existingFolders, existingCards, existingMedia;
  if (mode !== 'replace') {
    const [dList, fList, cList, mList] = await Promise.all([
      getAllDecks(),
      getAllFolders(),
      getAllCards(),
      getAll('media')
    ]);
    existingDecks = new Set(dList.map((d) => d.id));
    existingFolders = new Set(fList.map((f) => f.id));
    existingCards = new Set(cList.map((c) => c.id));
    existingMedia = new Set(mList.map((m) => m.id));
  } else {
    const clearTx = db.transaction(['folders', 'decks', 'cards', 'media'], 'readwrite');
    clearTx.objectStore('folders').clear();
    clearTx.objectStore('decks').clear();
    clearTx.objectStore('cards').clear();
    clearTx.objectStore('media').clear();
    await new Promise((resolve, reject) => {
      clearTx.oncomplete = resolve;
      clearTx.onerror = () => reject(clearTx.error);
    });
  }

  const tx = db.transaction(['folders', 'decks', 'cards', 'media'], 'readwrite');
  const fStore = tx.objectStore('folders');
  const dStore = tx.objectStore('decks');
  const cStore = tx.objectStore('cards');
  const mStore = tx.objectStore('media');

  if (mode === 'replace') {
    for (const f of folders) fStore.put(f);
    for (const d of decks) dStore.put(d);
    for (const c of cards) cStore.put(c);
    for (const m of media) mStore.put(m);
  } else {
    // Chế độ Gộp thêm: tạo ID mới nếu trùng để tránh ghi đè dữ liệu hiện có
    const folderMap = new Map();
    for (const f of folders) {
      if (existingFolders.has(f.id)) {
        folderMap.set(f.id, f.id);
      } else {
        fStore.put(f);
        folderMap.set(f.id, f.id);
      }
    }

    const mediaMap = new Map();
    for (const m of media) {
      if (existingMedia.has(m.id)) {
        const newId = generateId('img');
        mediaMap.set(m.id, newId);
        mStore.put({ ...m, id: newId });
      } else {
        mediaMap.set(m.id, m.id);
        mStore.put(m);
      }
    }

    const deckMap = new Map();
    for (const d of decks) {
      const newDeckId = existingDecks.has(d.id) ? generateId('deck') : d.id;
      deckMap.set(d.id, newDeckId);
      dStore.put({
        ...d,
        id: newDeckId,
        folderId: d.folderId ? (folderMap.get(d.folderId) || null) : null
      });
    }

    const groupMap = new Map();
    for (const c of cards) {
      let newGroupId = c.occlusionGroupId || null;
      if (newGroupId) {
        if (!groupMap.has(newGroupId)) {
          groupMap.set(newGroupId, generateId('occ'));
        }
        newGroupId = groupMap.get(newGroupId);
      }
      const newCardId = c.id && !existingCards.has(c.id) ? c.id : generateId('card');
      existingCards.add(newCardId);
      cStore.put({
        ...c,
        id: newCardId,
        deckId: deckMap.get(c.deckId) || c.deckId,
        frontImageId: c.frontImageId ? (mediaMap.get(c.frontImageId) || c.frontImageId) : null,
        backImageId: c.backImageId ? (mediaMap.get(c.backImageId) || c.backImageId) : null,
        occlusionImageId: c.occlusionImageId ? (mediaMap.get(c.occlusionImageId) || c.occlusionImageId) : null,
        occlusionGroupId: newGroupId
      });
    }
  }

  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });

  return {
    folders: folders.length,
    decks: decks.length,
    cards: cards.length,
    media: media.length
  };
}

export async function getStorageStats() {
  const [folders, decks, cards, media] = await Promise.all([
    getAllFolders(),
    getAllDecks(),
    getAllCards(),
    getAll('media')
  ]);
  const totalBytes = media.reduce((sum, m) => sum + (m.size || 0), 0);
  return {
    folders: folders.length,
    decks: decks.length,
    cards: cards.length,
    media: media.length,
    totalBytes
  };
}

// ==========================================
// Dữ liệu mẫu lần đầu mở ứng dụng
// ==========================================
function createSampleDiagramDataUrl() {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');

  // Nền
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, 960, 540);

  // Tiêu đề
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Sơ đồ mẫu: Hệ tuần hoàn & Phổi cơ bản', 44, 56);
  ctx.fillStyle = '#64748B';
  ctx.font = '18px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Thử nghiệm tính năng Che nhãn trên ảnh (Image Occlusion)', 44, 88);

  // Hình minh họa trung tâm (Vòng tuần hoàn đơn giản)
  // Box Phổi (trên)
  ctx.fillStyle = '#DBEAFE';
  ctx.strokeStyle = '#3B82F6';
  ctx.lineWidth = 3;
  roundRect(ctx, 350, 125, 260, 86, 16, true, true);

  // Box Tim (giữa)
  ctx.fillStyle = '#FEE2E2';
  ctx.strokeStyle = '#EF4444';
  roundRect(ctx, 350, 265, 260, 86, 16, true, true);

  // Box Cơ thể (dưới)
  ctx.fillStyle = '#DCFCE7';
  ctx.strokeStyle = '#10B981';
  roundRect(ctx, 350, 405, 260, 86, 16, true, true);

  // Mũi tên nối
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 3;
  drawArrow(ctx, 430, 211, 430, 265);
  drawArrow(ctx, 530, 265, 530, 211);
  drawArrow(ctx, 430, 351, 430, 405);
  drawArrow(ctx, 530, 405, 530, 351);

  // Nhãn chữ bên trong các hộp (sẽ được che bởi 3 ô mask chuẩn hóa)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, sans-serif';

  ctx.fillStyle = '#1E3A8A';
  ctx.fillText('Phổi (Trao đổi khí)', 480, 168);

  ctx.fillStyle = '#991B1B';
  ctx.fillText('Tim (Bơm máu)', 480, 308);

  ctx.fillStyle = '#065F46';
  ctx.fillText('Mô & Cơ quan', 480, 448);

  // Ghi chú hai bên
  ctx.textAlign = 'left';
  ctx.font = '16px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('Máu giàu O₂ →', 180, 240);
  ctx.fillText('← Máu giàu CO₂', 635, 240);

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    width: 960,
    height: 540
  };
}

function roundRect(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fill) ctx.fill();
  if (stroke) ctx.stroke();
}

function drawArrow(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const len = 10;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - len * Math.cos(angle - Math.PI / 6), y2 - len * Math.sin(angle - Math.PI / 6));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - len * Math.cos(angle + Math.PI / 6), y2 - len * Math.sin(angle + Math.PI / 6));
  ctx.stroke();
}

function createForgettingCurveDataUrl() {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 500;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, 900, 500);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Đường cong quên Ebbinghaus & Ôn tập SRS', 44, 52);

  // Trục tọa độ
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(90, 95);
  ctx.lineTo(90, 415);
  ctx.lineTo(840, 415);
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = '15px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('100%', 38, 110);
  ctx.fillText('50%', 45, 255);
  ctx.fillText('0%', 55, 415);
  ctx.fillText('Ngày 1', 120, 445);
  ctx.fillText('Ngày 3', 310, 445);
  ctx.fillText('Ngày 7', 520, 445);
  ctx.fillText('Ngày 14', 730, 445);

  // Đường không ôn tập (đỏ đứt nét)
  ctx.strokeStyle = '#EF4444';
  ctx.lineWidth = 3.5;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(90, 105);
  ctx.quadraticCurveTo(210, 340, 820, 395);
  ctx.stroke();
  ctx.setLineDash([]);

  // Đường có ôn tập SRS (xanh lá)
  ctx.strokeStyle = '#10B981';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(90, 105);
  ctx.quadraticCurveTo(115, 195, 145, 215);
  ctx.lineTo(145, 105);
  ctx.quadraticCurveTo(230, 175, 330, 195);
  ctx.lineTo(330, 105);
  ctx.quadraticCurveTo(430, 145, 540, 165);
  ctx.lineTo(540, 105);
  ctx.quadraticCurveTo(680, 125, 820, 140);
  ctx.stroke();

  // Chú thích
  ctx.fillStyle = '#10B981';
  ctx.fillRect(540, 260, 22, 10);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 16px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Có ôn lại đúng lúc (SRS)', 572, 270);

  ctx.fillStyle = '#EF4444';
  ctx.fillRect(540, 295, 22, 10);
  ctx.fillStyle = '#0F172A';
  ctx.fillText('Không ôn lại (quên nhanh)', 572, 305);

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    width: 900,
    height: 500
  };
}

function createEarAnatomySampleDataUrl() {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 460;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, 900, 460);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Phân chia giải phẫu Tai (Ví dụ thẻ hình ảnh)', 44, 52);

  const boxes = [
    { x: 55, y: 120, w: 235, h: 250, fill: '#DBEAFE', stroke: '#3B82F6', title: '1. Tai ngoài', desc: 'Vành tai & Ống tai ngoài\nThu nhận sóng âm', color: '#1E3A8A' },
    { x: 332, y: 120, w: 235, h: 250, fill: '#FEF3C7', stroke: '#F59E0B', title: '2. Tai giữa', desc: 'Màng nhĩ & Chuỗi xương con\n(Búa - Đe - Bàn đạp)', color: '#92400E' },
    { x: 610, y: 120, w: 235, h: 250, fill: '#DCFCE7', stroke: '#10B981', title: '3. Tai trong', desc: 'Ốc tai & Tiền đình\nNghe & Thăng bằng', color: '#065F46' }
  ];

  boxes.forEach((b) => {
    ctx.fillStyle = b.fill;
    ctx.strokeStyle = b.stroke;
    ctx.lineWidth = 3;
    roundRect(ctx, b.x, b.y, b.w, b.h, 18, true, true);

    ctx.fillStyle = b.color;
    ctx.textAlign = 'center';
    ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(b.title, b.x + b.w / 2, b.y + 68);

    ctx.fillStyle = '#334155';
    ctx.font = '17px -apple-system, BlinkMacSystemFont, sans-serif';
    b.desc.split('\n').forEach((line, idx) => {
      ctx.fillText(line, b.x + b.w / 2, b.y + 135 + idx * 32);
    });
  });

  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 3;
  drawArrow(ctx, 290, 245, 332, 245);
  drawArrow(ctx, 567, 245, 610, 245);

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    width: 900,
    height: 460
  };
}

function createShortcutsCardDataUrl() {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 460;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#EEF2FF';
  ctx.fillRect(0, 0, 900, 460);

  ctx.fillStyle = '#312E81';
  ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Mẹo học nhanh trên Máy tính & iPhone', 48, 56);

  const items = [
    ['Space', 'Lật thẻ xem đáp án'],
    ['Phím 1 - 2 - 3 - 4', 'Đánh giá nhanh: Quên / Khó / Nhớ / Dễ'],
    ['Ctrl+V / Cmd+V', 'Dán ảnh trực tiếp khi tạo thẻ hoặc Che nhãn'],
    ['Vuốt trái / phải', 'Đánh dấu Quên hoặc Nhớ trên màn hình cảm ứng']
  ];

  items.forEach(([key, desc], idx) => {
    const y = 105 + idx * 80;
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#C7D2FE';
    ctx.lineWidth = 2;
    roundRect(ctx, 48, y, 804, 64, 14, true, true);

    ctx.fillStyle = '#4F46E5';
    roundRect(ctx, 64, y + 14, 210, 36, 10, true, false);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.font = 'bold 16px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(key, 169, y + 37);

    ctx.fillStyle = '#1E293B';
    ctx.textAlign = 'left';
    ctx.font = '18px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(desc, 296, y + 38);
  });

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    width: 900,
    height: 460
  };
}

export async function seedSampleDataIfEmpty() {
  if (localStorage.getItem(SEED_FLAG_KEY)) return false;
  const existingDecks = await getAllDecks();
  if (existingDecks.length > 0) {
    localStorage.setItem(SEED_FLAG_KEY, '1');
    return false;
  }

  const folder = await saveFolder({
    name: 'Bộ thẻ mẫu',
    color: '#4F46E5'
  });

  const deck = await saveDeck({
    folderId: folder.id,
    name: 'Bộ thẻ mẫu (10 thẻ: Chữ, Ảnh & Che nhãn)',
    description: '10 thẻ minh họa đầy đủ: thẻ chữ, thẻ có ảnh mặt trước/sau, và sơ đồ Che nhãn (Image Occlusion).'
  });

  const [diagram, curveImg, earImg, shortcutImg] = await Promise.all([
    Promise.resolve(createSampleDiagramDataUrl()),
    Promise.resolve(createForgettingCurveDataUrl()),
    Promise.resolve(createEarAnatomySampleDataUrl()),
    Promise.resolve(createShortcutsCardDataUrl())
  ]);

  const [occMedia, curveMedia, earMedia, shortcutMedia] = await Promise.all([
    saveMediaDirect({ dataUrl: diagram.dataUrl, mimeType: 'image/jpeg', width: diagram.width, height: diagram.height }),
    saveMediaDirect({ dataUrl: curveImg.dataUrl, mimeType: 'image/jpeg', width: curveImg.width, height: curveImg.height }),
    saveMediaDirect({ dataUrl: earImg.dataUrl, mimeType: 'image/jpeg', width: earImg.width, height: earImg.height }),
    saveMediaDirect({ dataUrl: shortcutImg.dataUrl, mimeType: 'image/jpeg', width: shortcutImg.width, height: shortcutImg.height })
  ]);

  const masks = [
    { id: 'm1', x: 365 / 960, y: 138 / 540, w: 230 / 960, h: 60 / 540, label: 'Phổi (Trao đổi khí)' },
    { id: 'm2', x: 365 / 960, y: 278 / 540, w: 230 / 960, h: 60 / 540, label: 'Tim (Bơm máu)' },
    { id: 'm3', x: 365 / 960, y: 418 / 540, w: 230 / 960, h: 60 / 540, label: 'Mô & Cơ quan' }
  ];

  const groupId = generateId('occ');
  const now = Date.now();

  const sampleCards = [
    // 4 thẻ chữ cơ bản
    {
      deckId: deck.id,
      type: 'basic',
      frontText: 'Làm sao thêm ảnh nhanh vào thẻ trên máy tính?',
      backText: 'Nhấn Ctrl+V (hoặc Cmd+V trên Mac) để dán ảnh trực tiếp từ clipboard, hoặc bấm nút Chọn ảnh.',
      srs: defaultSrs(now)
    },
    {
      deckId: deck.id,
      type: 'basic',
      frontText: 'Cách chuyển bộ thẻ từ máy tính sang iPhone/iPad?',
      backText: 'Vào Sao lưu → Xuất file .json (kèm toàn bộ ảnh) rồi gửi qua AirDrop / Zalo / iCloud và Nhập lại trên iPhone.',
      srs: defaultSrs(now)
    },
    {
      deckId: deck.id,
      type: 'basic',
      frontText: 'Ubiquitous (tính từ tiếng Anh)',
      backText: 'Có mặt ở khắp mọi nơi, phổ biến rộng rãi.',
      srs: defaultSrs(now)
    },
    {
      deckId: deck.id,
      type: 'basic',
      frontText: 'Resilient (tính từ tiếng Anh)',
      backText: 'Kiên cường, có khả năng phục hồi nhanh sau khó khăn.',
      srs: defaultSrs(now)
    },
    // 3 thẻ có hình ảnh minh họa
    {
      deckId: deck.id,
      type: 'basic',
      frontText: 'Đường cong quên Ebbinghaus cho thấy điều gì?',
      backText: 'Nếu không ôn lại, trí nhớ giảm rất nhanh trong 24 giờ đầu; ôn tập đúng điểm rơi (SRS) giúp giữ tỷ lệ nhớ cao.',
      backImageId: curveMedia.id,
      srs: defaultSrs(now)
    },
    {
      deckId: deck.id,
      type: 'basic',
      frontText: 'Quan sát sơ đồ: Chuỗi xương con (Búa - Đe - Bàn đạp) nằm ở phần nào của tai?',
      frontImageId: earMedia.id,
      backText: 'Tai giữa (cùng với màng nhĩ, giúp truyền và khuếch đại rung động âm thanh).',
      srs: defaultSrs(now)
    },
    {
      deckId: deck.id,
      type: 'basic',
      frontText: 'Các phím tắt & cử chỉ nhanh khi học Flashcard là gì?',
      backText: 'Space để lật thẻ, phím 1–4 để đánh giá SRS, hoặc vuốt trái/phải trên màn hình cảm ứng.',
      backImageId: shortcutMedia.id,
      srs: defaultSrs(now)
    },
    // 3 thẻ Che nhãn trên ảnh (Image Occlusion)
    ...masks.map((m) => ({
      deckId: deck.id,
      type: 'occlusion',
      frontText: 'Điền tên phần đang được đánh dấu trên sơ đồ',
      backText: m.label,
      occlusionGroupId: groupId,
      occlusionImageId: occMedia.id,
      masks,
      activeMaskId: m.id,
      srs: defaultSrs(now)
    }))
  ];

  await saveCardsBatch(sampleCards);
  localStorage.setItem(SEED_FLAG_KEY, '1');
  return true;
}

const BUILT_IN_DECKS = [
  {
    flagKey: 'flashcard_pwa_builtin_tien_dinh_2026_v2_img',
    deckId: 'deck_tien_dinh_thay_quang_2026',
    url: './decks/tien-dinh-thay-quang-2026.json'
  },
  {
    flagKey: 'flashcard_pwa_builtin_ta_ump_tuan1_v1',
    deckId: 'deck_ta_ump_tuan1_tim_mach_ho_hap',
    url: './decks/ta-ump-tuan1-tim-mach-ho-hap.json'
  },
  {
    flagKey: 'flashcard_pwa_builtin_ta_ump_tuan2_v1',
    deckId: 'deck_ta_ump_tuan2_tieu_hoa_nha_khoa',
    url: './decks/ta-ump-tuan2-tieu-hoa-nha-khoa.json'
  }
];

export async function seedBuiltInDecks() {
  let importedAny = false;
  for (const item of BUILT_IN_DECKS) {
    if (localStorage.getItem(item.flagKey)) continue;
    try {
      const res = await fetch(item.url);
      if (!res.ok) continue;
      const payload = await res.json();
      const existing = await getDeck(item.deckId);
      if (existing) {
        const oldCards = await getCardsByDeck(item.deckId);
        const srsById = new Map();
        const srsByFront = new Map();
        for (const old of oldCards) {
          if (old.srs) {
            if (old.id) srsById.set(old.id, old.srs);
            const frontKey = (old.frontText || '').trim().toLowerCase();
            if (frontKey && !srsByFront.has(frontKey)) {
              srsByFront.set(frontKey, old.srs);
            }
          }
        }
        if (Array.isArray(payload.cards)) {
          payload.cards = payload.cards.map((c) => {
            const frontKey = (c.frontText || '').trim().toLowerCase();
            const preservedSrs = srsById.get(c.id) || (frontKey ? srsByFront.get(frontKey) : null);
            return preservedSrs ? { ...c, srs: preservedSrs } : c;
          });
        }
        await deleteDeckCascade(item.deckId);
      }
      await importBackup(payload, 'merge');
      localStorage.setItem(item.flagKey, '1');
      importedAny = true;
    } catch (err) {
      console.warn('Không thể tự nạp bộ thẻ tích hợp:', item.url, err);
    }
  }
  return importedAny;
}
