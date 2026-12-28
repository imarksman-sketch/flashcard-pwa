/**
 * Text-to-Speech (TTS) offline dùng Web Speech API tích hợp sẵn trên trình duyệt / iOS / macOS.
 * Tự lọc phần tiếng Anh sạch (bỏ phiên âm /IPA/, nhãn tiếng Việt và ghi chú trong ngoặc).
 */

const TTS_RATE_KEY = 'flashcard_pwa_tts_rate';
const VIETNAMESE_CHAR_RE = /[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/i;
const PAREN_VI_RE = /\([^)]*[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ][^)]*\)/gi;
const LEADING_LABEL_RE = /^(?:Nói với BN|Nghĩa|Layman'?s term|Câu mẫu|Writing|Speaking|Gợi ý)\s*:\s*/i;
const IPA_BLOCK_RE = /\/[^\s/][^/]*[^\s/]\//g;

const PREFERRED_VOICE_KEYWORDS = [
  'samantha',
  'alex',
  'ava',
  'allison',
  'enhanced',
  'google us english'
];

export function isTtsSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    'SpeechSynthesisUtterance' in window
  );
}

export function getTtsRate() {
  try {
    const raw = localStorage.getItem(TTS_RATE_KEY);
    const val = Number(raw);
    return val === 0.8 ? 0.8 : 1.0;
  } catch {
    return 1.0;
  }
}

export function setTtsRate(rate) {
  const normalized = Number(rate) < 1 ? 0.8 : 1.0;
  try {
    localStorage.setItem(TTS_RATE_KEY, String(normalized));
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
  return normalized;
}

/**
 * Trích xuất phần tiếng Anh sạch để đọc từ nội dung thẻ.
 * Trả về { term: dòng tiếng Anh đầu tiên, full: toàn bộ các dòng nối nhau }.
 */
export function extractSpeakableEnglish(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { term: '', full: '' };

  const cleanLines = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;

    // Xóa khối phiên âm /IPA/
    line = line.replace(IPA_BLOCK_RE, ' ');
    // Chuyển dấu phân cách " / " thành ", " để giọng đọc tự nhiên (vd: chest pain / tightness)
    line = line.replace(/\s*\/\s*/g, ', ');
    // Xóa nhãn đầu dòng tiếng Việt/gợi ý
    line = line.replace(LEADING_LABEL_RE, '');
    // Xóa ghi chú tiếng Việt trong ngoặc
    line = line.replace(PAREN_VI_RE, ' ');
    // Thay dấu ... bằng khoảng trắng cho đọc mượt
    line = line.replace(/\.{2,}|…/g, ' ');
    // Bỏ ký tự bullet đầu dòng nếu có
    line = line.replace(/^[•\-*]\s*/, '');
    // Gom khoảng trắng thừa
    line = line.replace(/\s+/g, ' ').trim();

    if (!line) continue;
    if (!/[A-Za-z]{2,}/.test(line)) continue;
    if (VIETNAMESE_CHAR_RE.test(line)) continue;

    cleanLines.push(line);
  }

  return {
    term: cleanLines[0] || '',
    full: cleanLines.join('. ')
  };
}

function pickEnglishVoice() {
  if (!isTtsSupported()) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (voices.length === 0) return null;

  const enUsVoices = voices.filter((v) => /^en[-_]US$/i.test(v.lang));
  for (const kw of PREFERRED_VOICE_KEYWORDS) {
    const match = enUsVoices.find((v) => (v.name || '').toLowerCase().includes(kw));
    if (match) return match;
  }
  if (enUsVoices.length > 0) return enUsVoices[0];

  const anyEn = voices.find((v) => /^en([-_]|$)/i.test(v.lang));
  return anyEn || null;
}

export function stopSpeech() {
  if (!isTtsSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Bỏ qua lỗi trình duyệt
  }
}

export function speakEnglish(text, { rate, onStart, onEnd } = {}) {
  const content = String(text || '').trim();
  if (!isTtsSupported() || !content) return false;

  stopSpeech();

  const utterance = new SpeechSynthesisUtterance(content);
  utterance.lang = 'en-US';
  utterance.rate = rate || getTtsRate();

  const voice = pickEnglishVoice();
  if (voice) {
    utterance.voice = voice;
  }

  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    if (typeof onEnd === 'function') onEnd();
  };

  utterance.onstart = () => {
    if (typeof onStart === 'function') onStart();
  };
  utterance.onend = done;
  utterance.onerror = done;

  try {
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    done();
    return false;
  }
}
