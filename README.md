# HEMS web – giai đoạn 5

Trang điều khiển HEMS: đăng nhập Supabase, đo điện trực tiếp qua EMQX (MQTT over WebSocket), tiền điện và lịch sử từ Supabase, cập nhật firmware qua mạng (OTA).

## Cấu trúc

| File | Nội dung |
|---|---|
| `index.html` | Giao diện |
| `config.js` | `SUPABASE_URL` và khóa publishable (được phép công khai) |
| `css/style.css` | Kiểu dáng, tự đổi nền tối theo máy |
| `js/app.js` | Đăng nhập, MQTT, biểu đồ, thẻ RFID, cấu hình, OTA |

## Cần có trước

- Đã chạy `hems_supabase_schema.sql`.
- Bảng `web_settings`: `mqtt_url = wss://<Address EMQX>:8084/mqtt`, `mqtt_pass` = mật khẩu `hems-web`.
- Đã tắt đăng ký và tạo tài khoản đăng nhập (Authentication → Users).
- Đã chạy `hems_ota_policy.sql` (cho nút OTA).

## Đưa lên Render (Static Site)

1. GitHub: repo `hems-web` → Add file → Upload files → kéo **nội dung** thư mục này (để `index.html` nằm ngay gốc repo) → Commit.
2. Render → New → **Static Site** → chọn repo. Build Command: để trống. Publish Directory: `.`
3. Mỗi lần commit lên GitHub, Render tự cập nhật trang.

## Cập nhật firmware bằng nút OTA

1. Arduino IDE: tăng `FW_VERSION` trong `config.h` → Sketch → Export Compiled Binary.
2. Đổi tên `build/esp32.esp32.esp32/hems_phase5.ino.bin` thành `hems_5.x.y.bin`, upload vào kho `firmware` (Supabase → Storage).
3. Web → Thiết bị và cập nhật → gõ tên file → **Cập nhật**.

Web tự xin link tải tạm 10 phút, tính MD5 và gửi lệnh (không retain). ESP32 chỉ nhận link của kho `firmware` thuộc project này.
