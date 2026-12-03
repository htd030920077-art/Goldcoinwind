# GoldCoinWind trên Telegram

Bản sửa chuyển trang thành viên thành Telegram Mini App cho `@GoldCoinWin_bot`.
Trang admin tiếp tục đăng nhập email/mật khẩu với Firebase hiện tại. Các chức năng
quản lý tiền và dữ liệu cũ được giữ nguyên. Chỉ bổ sung hỗ trợ hồ sơ Telegram không có email.

## Những việc đã có trong mã

- Tự đăng nhập khi mở từ Telegram bằng chữ ký `initData`, hết hạn sau 5 phút.
- Máy chủ xác minh chữ ký trước khi phát Firebase custom token; không tin `initDataUnsafe`.
- Telegram ID `12345` dùng UID ổn định `tg-12345`, không yêu cầu email/mật khẩu.
- Link ref: `https://t.me/GoldCoinWin_bot?startapp=ref_GCWtg-12345`.
- Chỉ ghi ref khi tạo tài khoản mới; không ghi đè ref hoặc số dư khi mở lại link.
- Tạo hồ sơ, đội nhóm và lượt ref trong một transaction. Một tài khoản Telegram chỉ
  được tính một lần. Đây không phải xác minh một người thật duy nhất.
- Giữ hạn chót thưởng ra mắt hiện tại `2026-12-04T23:00:00Z` và các quy tắc tài chính.
- Tài khoản web cũ vẫn nguyên dữ liệu. Chưa tự liên kết/chuyển tiền từ tài khoản web
  sang Telegram vì chưa có quyết định chuyển đổi và bằng chứng sở hữu cả hai tài khoản.
- QR chuyển tiền và việc admin duyệt thanh toán tiếp tục như cũ. Link checkout cũ
  vẫn là URL web; link ref mới dùng Telegram.

## Kích hoạt máy chủ xác thực (cần làm trước khi thay trang đang chạy)

GitHub Pages chỉ phục vụ file tĩnh và không chạy endpoint xác thực.
Repo đã có endpoint Node cho Vercel tại `api/telegram-auth.mjs`.

1. Import repository vào Vercel, chọn nhánh thử nghiệm của PR và preset **Other**.
   Không đặt build command; giữ output directory mặc định, dùng Node 22.22.2 trở lên.
2. Trong environment variables phía máy chủ, đặt:
   - `TELEGRAM_BOT_TOKEN`: token lấy trong BotFather, không commit hoặc gửi vào chat.
   - `FIREBASE_PROJECT_ID`: `goldcoinwin`.
   - `FIREBASE_SERVICE_ACCOUNT_JSON`: JSON service account của đúng dự án Firebase.
     Tài khoản này cần quyền Firestore và ký custom token. Lưu làm secret phía máy chủ.
   - `ALLOWED_ORIGINS`: các origin giao diện được phép, ngăn cách bởi dấu phẩy,
     ví dụ `https://goldcoinwind.xyz,https://YOUR-DEPLOYMENT.vercel.app`.
3. Deploy và đặt `authEndpoint` trong `telegram-config.js` thành
   `https://YOUR-DEPLOYMENT.vercel.app/api/telegram-auth` nếu giao diện tiếp tục ở GitHub Pages.
   Nếu giao diện và endpoint cùng ở Vercel, để chuỗi rỗng.
4. Đối chiếu và xuất bản `firestore.rules` vào đúng dự án Firebase. Bản copy trong
   màn hình admin cũng đã đồng bộ. File trong GitHub không tự thay quy tắc đang chạy.
5. Trong BotFather, chọn bot → Bot Settings → Configure Mini App → Main Mini App,
   bật và đặt URL giao diện HTTPS. Giữ Menu Button trỏ cùng URL. **Main Mini App**
   là điều kiện để các link `?startapp=` mở trực tiếp được.
6. Mở bot thật trên Telegram, đăng nhập bằng hai tài khoản khác nhau để thử ref,
   kiểm tra UID, đội nhóm và số dư ở admin. Mở lại link bằng người cũ: số lượt không tăng.
7. Sau khi thử thành công mới hợp nhất PR và cập nhật URL đang dùng.

Không cần webhook hay tiến trình bot riêng cho cách mở bằng Menu Button/Main Mini App này.
Không đưa service account hoặc token vào file HTML/JS công khai. Với tải lớn, đặt
rate limit/WAF ở nhà cung cấp trước endpoint. CORS không thay thế xác thực chữ ký.

## Kiểm tra

`npm ci` rồi `npm test`. Test dùng Firestore giả lập trong bộ nhớ để kiểm tra logic
transaction và chữ ký; không gọi Firebase thật, không thay số dư thật. Cần kiểm tra
thêm với Firebase thật, quy tắc đã publish và Telegram thật trước khi phát hành.
Bộ test DOM còn kiểm tra cửa mở Telegram, đăng nhập tự động, chia sẻ ref và báo
lỗi phiên hết hạn bằng dịch vụ giả lập. Chưa kiểm tra bố cục bằng trình duyệt thật.

Tài liệu: https://core.telegram.org/bots/webapps và
https://firebase.google.com/docs/auth/admin/create-custom-tokens
