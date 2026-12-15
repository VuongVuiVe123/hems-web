# HEMS web – giai đoạn 5

Trang điều khiển HEMS: đăng nhập Supabase, đo điện trực tiếp qua EMQX (MQTT over WebSocket), tiền điện và lịch sử từ Supabase.

## Cấu trúc

| File | Nội dung |
|---|---|
| `index.html` | Giao diện |
| `config.js` | `SUPABASE_URL` và khóa publishable (được phép công khai) |
| `css/style.css` | Kiểu dáng, tự đổi nền tối theo máy |
| `js/app.js` | Đăng nhập, MQTT, biểu đồ, thẻ RFID, cấu hình, OTA |

## Cần có trước (bước 2 trong hướng dẫn)

- Đã chạy `hems_supabase_schema.sql`.
- Bảng `web_settings`: `mqtt_url = wss://<Address EMQX>:8084/mqtt`, `mqtt_pass` = mật khẩu `hems-web`.
- Đã tắt đăng ký và tạo tài khoản đăng nhập (Authentication → Users).

## Đưa lên Render (Static Site)

1. GitHub: tạo repo `hems-web` → Add file → Upload files → kéo **nội dung** thư mục này (để `index.html` nằm ngay gốc repo) → Commit.
2. Render → New → **Static Site** → chọn repo.
   - Build Command: để trống
   - Publish Directory: `.`
3. Deploy. Mở link `https://<ten>.onrender.com` và đăng nhập.

## Ghi chú

- Mật khẩu MQTT không nằm trong code: web đọc từ `web_settings` sau khi đăng nhập.
- Nút OTA gọi Edge Function `ota-url` với `{ "file": "<ten file>.bin" }` (bước 4).
