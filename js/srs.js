/**
 * Thuật toán Lặp lại ngắt quãng SM-2 (Spaced Repetition)
 * Đánh giá 4 mức:
 *   1 = Quên (Again)
 *   2 = Khó (Hard)
 *   3 = Nhớ (Good)
 *   4 = Dễ (Easy)
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export function defaultSrs(now = Date.now()) {
  return {
    interval: 0,
    easeFactor: 2.5,
    repetitions: 0,
    dueDate: now,
    lapses: 0,
    lastReviewed: null
  };
}

/**
 * Tính trạng thái SRS tiếp theo dựa trên đánh giá (1..4).
 */
export function reviewCard(srsInput, rating, now = Date.now()) {
  const srs = { ...defaultSrs(now), ...(srsInput || {}) };
  let { interval, easeFactor, repetitions, lapses } = srs;

  if (rating === 1) {
    // Quên: đặt lại nhịp lặp, học lại sau vài phút trong phiên
    repetitions = 0;
    interval = 0;
    lapses += 1;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      interval,
      easeFactor: Number(easeFactor.toFixed(2)),
      repetitions,
      lapses,
      lastReviewed: now,
      dueDate: now + 10 * MINUTE_MS
    };
  }

  if (rating === 2) {
    // Khó
    if (repetitions === 0) {
      interval = 0.5; // 12 giờ
    } else if (repetitions === 1) {
      interval = 1;
    } else {
      interval = Math.max(1, Math.round(interval * 1.2));
    }
    repetitions += 1;
    easeFactor = Math.max(1.3, easeFactor - 0.15);
  } else if (rating === 3) {
    // Nhớ (Good)
    if (repetitions === 0) {
      interval = 1;
    } else if (repetitions === 1) {
      interval = 4;
    } else {
      interval = Math.max(2, Math.round(interval * easeFactor));
    }
    repetitions += 1;
  } else {
    // Dễ (Easy)
    if (repetitions === 0) {
      interval = 4;
    } else if (repetitions === 1) {
      interval = 7;
    } else {
      interval = Math.max(4, Math.round(interval * easeFactor * 1.3));
    }
    repetitions += 1;
    easeFactor = Math.min(3.2, easeFactor + 0.15);
  }

  return {
    interval,
    easeFactor: Number(easeFactor.toFixed(2)),
    repetitions,
    lapses,
    lastReviewed: now,
    dueDate: now + interval * DAY_MS
  };
}

/**
 * Định dạng khoảng thời gian ngắn gọn bằng tiếng Việt.
 */
export function formatIntervalDays(days) {
  if (days <= 0) return '< 10 phút';
  if (days < 1) {
    const hours = Math.max(1, Math.round(days * 24));
    return `${hours} giờ`;
  }
  if (days === 1) return '1 ngày';
  if (days < 14) return `${days} ngày`;
  if (days < 30) {
    const weeks = Math.round(days / 7);
    return `${weeks} tuần`;
  }
  if (days < 365) {
    const months = Math.round(days / 30);
    return `${months} tháng`;
  }
  const years = (days / 365).toFixed(1).replace(/\.0$/, '');
  return `${years} năm`;
}

/**
 * Trả về nhãn thời gian dự kiến cho 4 nút đánh giá.
 */
export function previewIntervals(srsInput, now = Date.now()) {
  const r1 = reviewCard(srsInput, 1, now);
  const r2 = reviewCard(srsInput, 2, now);
  const r3 = reviewCard(srsInput, 3, now);
  const r4 = reviewCard(srsInput, 4, now);
  return {
    1: formatIntervalDays(r1.interval),
    2: formatIntervalDays(r2.interval),
    3: formatIntervalDays(r3.interval),
    4: formatIntervalDays(r4.interval)
  };
}

/**
 * Kiểm tra thẻ có đến hạn ôn tập hay chưa.
 */
export function isDue(card, now = Date.now()) {
  if (!card || !card.srs) return true;
  return (card.srs.dueDate || 0) <= now;
}
