/**
 * Nhập nhanh văn bản từ Quizlet / Excel và Sao lưu / Khôi phục tệp JSON.
 */

export function resolveSeparator(preset, customValue = '') {
  switch (preset) {
    case 'tab':
      return '\t';
    case 'comma':
      return ',';
    case 'semicolon':
      return ';';
    case 'dash':
      return ' - ';
    case 'newline':
      return '\n';
    case 'blankline':
      return /\r?\n\s*\r?\n/;
    case 'custom':
      return customValue || '\t';
    default:
      return preset;
  }
}

/**
 * Phân tích văn bản dán từ Quizlet (Export) hoặc Excel/Google Sheets.
 */
export function parseBulkText(rawText, termSepPreset = 'tab', cardSepPreset = 'newline', customTermSep = '', customCardSep = '') {
  const text = (rawText || '').trim();
  if (!text) return { items: [], skipped: 0 };

  const cardSep = resolveSeparator(cardSepPreset, customCardSep);
  const termSep = resolveSeparator(termSepPreset, customTermSep);

  const chunks =
    cardSep instanceof RegExp
      ? text.split(cardSep)
      : cardSep === '\n'
      ? text.split(/\r?\n/)
      : text.split(cardSep);

  const items = [];
  let skipped = 0;

  for (const rawChunk of chunks) {
    const line = rawChunk.trim();
    if (!line) continue;

    const idx = line.indexOf(termSep);
    if (idx === -1) {
      skipped += 1;
      continue;
    }

    const frontText = line.slice(0, idx).trim();
    const backText = line.slice(idx + termSep.length).trim();

    if (!frontText && !backText) {
      skipped += 1;
      continue;
    }

    items.push({ frontText, backText });
  }

  return { items, skipped };
}

/**
 * Tải xuống tệp JSON sao lưu.
 */
export function downloadJson(data, filename) {
  const jsonStr = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Đọc và kiểm tra cấu trúc tệp sao lưu .json từ máy người dùng.
 */
export function readJsonFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!parsed || !Array.isArray(parsed.decks) || !Array.isArray(parsed.cards)) {
          reject(new Error('Tệp JSON không đúng định dạng sao lưu FlashCard.'));
          return;
        }
        resolve(parsed);
      } catch (err) {
        reject(new Error('Không thể đọc tệp JSON: ' + err.message));
      }
    };
    reader.onerror = () => reject(new Error('Lỗi đọc tệp từ thiết bị.'));
    reader.readAsText(file, 'utf-8');
  });
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function todaySlug() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
