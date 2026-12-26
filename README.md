# FlashCard Pro (PWA — Chạy trên GitHub Pages, iPhone, iPad & Máy tính)

Ứng dụng học thẻ ghi nhớ cá nhân miễn phí 100%, hỗ trợ tải/dán ảnh thoải mái, **Che nhãn trên ảnh (Image Occlusion)**, **Lặp lại ngắt quãng (SM-2)**, **Trắc nghiệm 4 đáp án**, **Nhập nhanh từ Quizlet/Excel** và **Chạy Offline trên iPhone/iPad**.

---

## 1. Cách đưa lên GitHub Pages (Miễn phí, mất ~2 phút)

1. Tạo một tài khoản trên [GitHub](https://github.com) (nếu chưa có) và tạo một **Repository mới** (ví dụ tên `flashcard-pro`, để chế độ **Public** hoặc Private đều được với gói hỗ trợ, khuyến nghị **Public** cho tài khoản miễn phí).
2. Tải toàn bộ các tệp và thư mục trong thư mục `flashcard-pwa/` lên nhánh `main` của repository đó (`index.html`, `styles.css`, `manifest.json`, `sw.js`, thư mục `js/`, thư mục `icons/`).
   - *Lưu ý:* Đặt `index.html` ở **thư mục gốc** của repository.
3. Trên GitHub, vào **Settings → Pages**:
   - Mục **Source**: chọn **Deploy from a branch**.
   - Mục **Branch**: chọn **`main`** và thư mục **`/ (root)`**, rồi bấm **Save**.
4. Chờ khoảng 1–2 phút, tải lại trang **Settings → Pages** sẽ thấy đường link web của bạn dạng:
   `https://<tên-tài-khoản>.github.io/<tên-repo>/`

---

## 2. Cách cài thành App trên iPhone / iPad

1. Mở đường link GitHub Pages ở trên bằng trình duyệt **Safari** trên iPhone/iPad.
2. Bấm nút **Chia sẻ (Share)** (biểu tượng ô vuông có mũi tên hướng lên).
3. Cuộn xuống chọn **Thêm vào Màn hình chính (Add to Home Screen)** → bấm **Thêm**.
4. Từ nay bạn có thể mở biểu tượng **FlashCard** ngay từ màn hình chính toàn màn hình như app thật, chọn ảnh trực tiếp từ Thư viện ảnh và học kể cả khi bật chế độ Máy bay (Offline).

---

## 3. Đồng bộ dữ liệu giữa Máy tính ↔ iPhone / iPad

Vì toàn bộ dữ liệu và hình ảnh được lưu cục bộ an toàn trên trình duyệt của từng thiết bị (IndexedDB):
- Để chuyển bộ thẻ vừa tạo trên máy tính sang iPhone/iPad (hoặc ngược lại):
  1. Bấm **💾 Sao lưu** → **Tải xuống tệp sao lưu (.json)** (hoặc vào từng bộ thẻ bấm **📤 Xuất bộ thẻ**).
  2. Gửi tệp `.json` qua **AirDrop / iCloud Drive / Zalo**.
  3. Trên thiết bị còn lại, mở app → **💾 Sao lưu → Chọn tệp .json** → chọn **➕ Gộp thêm** hoặc **⚠️ Ghi đè tất cả**.

---

## 4. Nhập nhanh bộ thẻ từ Quizlet hoặc Excel

1. Trên Quizlet: mở bộ thẻ muốn chuyển → bấm **⋯ → Export (Xuất)** → bấm **Copy text**.
2. Trong FlashCard Pro: bấm **📋 Nhập Quizlet** → dán vào ô văn bản → xem trước danh sách thẻ → bấm **Nhập thẻ**.
   - *Nếu bạn copy từ 2 cột của Excel hoặc Google Sheets cũng dán thẳng vào tương tự.*
