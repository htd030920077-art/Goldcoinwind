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
- Giữ hạn chót thưởng ra mắt hiện tại `2026-12-09T23:00:00Z` và các quy tắc tài chính.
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

Menu Button/Main Mini App không cần webhook để mở game. Lời chào /start dùng webhook riêng bên dưới.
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

## Nạp USDT BEP20 có xác minh blockchain

Mã mới trên nhánh Telegram có `api/bep20-deposit.mjs`. Không cần khóa ví hay quyền
chuyển tiền: máy chủ chỉ đọc blockchain và ghi sổ số dư sau xác minh. Chưa thực hiện
giao dịch tiền thật khi phát triển/kiểm thử.

- Tạo đơn bằng Firebase ID token; UID lấy từ token đã kiểm tra thu hồi, không lấy từ nội dung gửi lên.
- Mỗi thành viên chỉ có một đơn đang chờ. Đơn tồn tại 30 phút.
- Cần chuyển đúng số có phần lẻ đối chiếu (thêm tối đa 0,000999 USDT; tại trần hạn mức có thể giữ số gốc).
  **Toàn bộ số nhận, kể cả phần lẻ, được cộng vào ví; không thu phí này.**
- Kiểm tra mạng 56, hợp đồng `0x55d398326f99059ff775485246999027b3197955`,
  sự kiện Transfer, ví nhận, số lượng 18 số thập phân, block chuẩn, thời gian đơn
  và ít nhất 12 xác nhận. TXID trước khi tạo đơn hoặc sau thời hạn không tự ghi nhận.
- Cộng tiền, đánh dấu TXID và ghi lịch sử cùng transaction. Marker `gcwTransfers`
  dùng chung luồng nạp thủ công để không cộng lại cùng giao dịch.
- Hoa hồng chỉ áp dụng lần nạp thực đầu tiên theo F1 15%, F2 3%, F3 2% hiện có.
  Tiền admin cộng/giftcode vẫn không phát sinh hoa hồng nạp.
- Tự kiểm tra mỗi 20 giây khi thành viên mở Ví → Nạp tiền; admin có thể kiểm tra
  tại Nạp / rút & ví nạp. **Chưa có lịch quét nền khi mọi người đều đóng ứng dụng.**
- RPC mặc định `https://bsc-rpc.publicnode.com`; có thể đặt `BSC_RPC_URL` riêng hỗ trợ
  `eth_getLogs` nếu bị giới hạn. Public BNB dataseed không hỗ trợ truy vấn log này.

Để kích hoạt sau khi triển khai:
1. Kiểm tra `GET /api/bep20-deposit` có `ready: true`. Secret Firebase giữ nguyên
   trên Vercel, không đưa vào GitHub hoặc chat.
2. Xuất bản `firestore.rules` mới cho cùng dự án `goldcoinwin`.
3. Admin → Thông số ứng dụng → bật **Bật nạp BEP20 tự xác minh**, lưu.
4. Admin → Nạp / rút & ví nạp → **Kiểm tra backend BEP20**, rồi **Tải / làm mới đơn nạp**.
5. Kiểm tra đơn/QR trên Telegram trước; chỉ thử tiền thật khi đã quyết định thử.
   Nếu gặp lỗi, tắt cờ trên để quay lại luồng thủ công; dữ liệu cũ vẫn giữ nguyên.

Giới hạn xác minh: kiểm thử tự động dùng dữ liệu giả lập, không thay thế lần kiểm
tra vận hành thực tế. Người chuyển sai số, sai mạng hoặc trễ hạn cần admin rà soát;
không được nhập ID thành viên làm bằng chứng thanh toán. Tránh gửi thêm tiền để
“thử sửa” một giao dịch chưa rõ trạng thái.

Khi bật tự xác minh, nút mua gói dùng số dư ví. Nếu còn thiếu, giao diện dẫn tới đơn nạp xác minh rồi cho tiếp tục gửi yêu cầu mua gói. Admin duyệt gói theo quy trình hiện có; việc nạp không tự mua gói hoặc trả hoa hồng lần nữa.

Kiểm tra transaction thực trong Firestore emulator (không dùng dự án thật):
```sh
npx firebase-tools emulators:exec --only firestore --project demo-goldcoinwind-bep20 --config firebase.bep20-emulator.json "node --test test/bep20-emulator.mjs"
```

## Lịch ra mắt ngày 10/12/2026

Mốc thống nhất là 00:00 ngày 10/12/2026 UTC+1 (`2026-12-09T23:00:00Z`). Mở bán gói thường và hoàn trả gói đặc biệt 10 USDT được dời đến mốc này. Chương trình mời 25 người vẫn nhận lượt đăng ký trước mốc mới; nhận gói ra mắt từ mốc mới. ID gói/quà giữ nguyên để bảo toàn đơn cũ và chống nhận trùng. Gói đặc biệt cũ có maturityAt ngày 05/12 hoặc 08/12 được tính hiệu lực thành 10/12 trong cả giao diện và quy tắc nhận tiền; không sửa số tiền đã trả. Gói 150% sau 48 giờ và lịch hằng ngày giữ nguyên. Cần xuất bản quy tắc Firestore mới.

## Lời chào /start

Mở admin trên Vercel → Telegram & đồng bộ → Kích hoạt lời chào bot. Nút dùng Firebase ID token và kiểm tra gcwAdmins phía máy chủ. Dùng TELEGRAM_BOT_TOKEN đã cấu hình, không cần đưa token ra trình duyệt hoặc nhập secret mới.

Máy chủ cập nhật mô tả mặc định tiếng Anh, danh sách lệnh, menu mở game và webhook /api/telegram-webhook. Nếu bot đang dùng webhook khác, hệ thống báo xung đột và không ghi đè. Secret webhook được dẫn xuất HMAC từ token bot, kiểm tra bằng timingSafeEqual. Sau khi đổi token trong Vercel, kích hoạt lại. Không trả secret ra giao diện.

/start, /help và /open trong chat riêng nhận lời chào có tên đã escape HTML, các nút mở game trong Telegram và cộng đồng. /start ref_GCW... giữ ref bằng link Main Mini App có startapp; backend vẫn xác minh initData như cũ. Việc gửi /start không tạo hồ sơ hoặc cộng tiền. Cập nhật cũ hơn 15 phút bị bỏ qua; không xóa hàng đợi Telegram.

Phản hồi gửi qua JSON webhook theo Bot API: không gọi gửi tin hàng loạt, không thử bằng chat thật khi kiểm thử. Nút Kiểm tra lời chào bot kiểm tra webhook hiện tại; để xác nhận giao tin thực tế cần gửi /start trong Telegram. Không cần đổi quy tắc Firestore.


## Chính sách gói và số dư mới

- Gói 150%/48 giờ ngừng nhận lượt mua mới. Hợp đồng cũ giữ lịch và số tiền đã chốt.
- Gói 15 USDT (`daily-15-v2`): 0,9 USDT sau mỗi 24 giờ, trong 50 ngày; tổng 45 USDT.
- Gói danh mục từ 50 USDT: 7% giá trị gói sau mỗi 24 giờ, trong 50 ngày (50 kỳ); tổng 350% giá trị gói.
- Không hoàn thêm vốn ngoài các kỳ trả nêu trên. Không sửa số tiền/kỳ đã ghi nhận của hợp đồng đang chạy.
- Mốc mở bán gói mới vẫn là 00:00 ngày 10/12/2026 UTC+1. Gói đặc biệt 10 → 15 USDT giữ điều kiện riêng hiện tại.
- Người chơi nạp tiền vào ví rồi mua qua `POST /api/investments`. Máy chủ kiểm tra Firebase ID token có kiểm tra thu hồi, giá và trạng thái gói, số dư, bảo trì và tối đa 3 hợp đồng. Trừ ví và kích hoạt hợp đồng trong cùng transaction; thời gian tính từ lúc mua thành công bằng đồng hồ máy chủ. Gửi lại cùng mã BUY không trừ lần hai.
- Hợp đồng lưu periodMs, periodAmount, periods và totalPayout. Các kỳ đã đến hạn được thu khi người chơi mở ứng dụng/nhận tiền; chưa có cron tự chi vào ví khi toàn bộ người chơi ngoại tuyến. Firestore dùng thời gian máy chủ chặn nhận sớm và chống trả lại kỳ đã nhận.
- Hoa hồng 10% / 3% / 2% trên mọi giao dịch nạp thành công, có biên nhận riêng từng đơn nạp. TXID đã ghi nhận không tính lại. Không trả hoa hồng lúc mua gói, nhận giftcode hoặc admin cộng số dư. Thống kê người nạp lần đầu vẫn chỉ tăng một lần cho mỗi thành viên.
- Rút tiền yêu cầu từng có khoản nạp được xác nhận và đã kích hoạt ít nhất một hợp đồng trả phí. Nạp tiền hoặc nhận gói miễn phí riêng lẻ không mở quyền rút. Hoàn tất gói không xóa lịch sử kích hoạt trả phí.
- Cần xuất bản `firestore.rules` mới: chặn tạo đơn mua từ client cũ và thêm điều kiện gói trả phí khi rút. Backend mua gói dùng Firebase Admin hiện có; không cần cung cấp thêm khóa bí mật.

Chính sách `plans-v3` áp dụng cho lượt mua mới: gói 15 USDT 6%/ngày và gói từ 50 USDT 7%/ngày, cùng thời hạn 50 ngày. Hợp đồng `plans-v2` đã kích hoạt giữ nguyên số kỳ, số tiền và phần mô tả cũ.


## QR tương thích sàn và hai bot thông báo

QR mặc định của đơn nạp chứa địa chỉ nhận BEP20 thuần. Trình quét ở ô địa chỉ rút của sàn không hỗ trợ EIP-681 nên trước đây dán cả URI và báo sai địa chỉ. Sàn không đảm bảo tự điền số tiền: chọn USDT / BNB Smart Chain (BEP20), dùng nút **Sao chép số tiền chính xác**, bảo đảm số nhận sau phí rút bằng số đơn. QR chứa mạng/token/số tiền vẫn có trong mục ví hỗ trợ liên kết thanh toán. Không cộng số dư chỉ vì đã quét QR. Không tạo đơn khác khi đơn hiện tại còn chờ và chưa hết hạn.

Thêm vào **Vercel → project goldcoinwind-telegram → Settings → Environment Variables → Production** rồi redeploy:

- `REGISTRATION_NOTIFY_BOT_TOKEN`: token bot thông báo đăng ký.
- `DEPOSIT_NOTIFY_BOT_TOKEN`: token bot thông báo nạp tiền.
- `TELEGRAM_NOTIFY_CHAT_ID`: ID chat nhận thông báo.

Không thay `TELEGRAM_BOT_TOKEN` của bot đăng nhập. Không lưu token vào mã frontend, GitHub, hoặc ảnh cấu hình công khai. Tài khoản nhận thông báo phải bấm Start với cả hai bot trước.

Đăng ký chỉ tạo sự kiện trong transaction tạo hồ sơ mới. Sau khi tạo custom token thành công mới thử gửi; đăng nhập lại không tạo sự kiện đăng ký mới. Nạp tự xác minh tạo sự kiện trong cùng transaction cộng ví; gửi sau commit. Khoản nạp admin duyệt được server kiểm tra trạng thái confirmed, ledger và audit cộng đủ balance/deposited, rồi mới gửi. Admin cộng số dư, giftcode, hoa hồng, đơn đang chờ và khoản nạp thất bại không gửi thông báo nạp thành công.

Outbox `gcwNotificationOutbox` chỉ server truy cập; không cần thay Firestore rules. Một mã sự kiện được claim trước khi gửi để hai thiết bị không gửi trùng. Thiếu cấu hình để pending; Telegram từ chối rõ ràng thì thử lại sau tối thiểu 60 giây trên lần đăng nhập/kiểm tra tiếp theo. Timeout hoặc lỗi mạng không rõ đã giao tin hay chưa để uncertain/sending và không tự gửi lại, tránh tin trùng. Chưa có cron gửi nền. Lỗi bot không đảo ngược đăng ký hay giao dịch ví. Không gửi tin thử giả như một sự kiện thật.


## Hoa hồng mua gói và bắt buộc tham gia nhóm

Chính sách mới thay thế hoa hồng nạp tiền: mỗi lần mua gói trả phí thành công trả F1 10%, F2 3%, F3 2% theo giá trị gói. Không yêu cầu người mua hoặc cấp trên phải từng nạp tiền. Tiền mua có thể là số dư khả dụng; chỉ cộng số dư hoặc nạp tiền chưa tạo hoa hồng. Gói tặng/miễn phí không có hoa hồng. Đơn mua, trừ ví, hợp đồng và hoa hồng được ghi trong cùng transaction; gửi lại cùng BUY không trả lại. Giữ nguyên các khoản đã trả; không tính hồi tố đơn mua cũ. Đơn chờ cũ chỉ trả khi được duyệt mua; nếu khoản nạp liên kết cùng ID đã trả hoa hồng trước đây thì không trả hai lần cho cùng đơn.

Gói `daily-7-v1`: 7 USDT, 0,42 USDT mỗi 24 giờ trong 50 ngày (tổng 21 USDT, không hoàn thêm vốn). Gói 15 USDT và các lịch cũ giữ nguyên. Gói mới giữ mốc mở bán 10/12/2026 UTC+1. Logo USDT được nhúng cục bộ dùng chung cho gói 7 và 15, không phụ thuộc URL ảnh ngoài.

Nhóm bắt buộc là nhóm đang gắn trong app: `https://t.me/goldcoinwind`. Thêm `@GoldCoinWin_bot` làm quản trị viên nhóm trước. `GET /api/telegram-membership` kiểm tra `botAdmin`; chỉ khi `botAdmin: true` mới đặt `TELEGRAM_REQUIRE_GROUP=true` ở Vercel Production và redeploy. Không bật cờ khi bot chưa đủ quyền. Đây là điều kiện mở Mini App, không thay đổi quyền mở cuộc trò chuyện Telegram hoặc lệnh /start.

Máy chủ dùng `getChatMember` với ID đã xác minh bằng chữ ký Telegram, trước khi tạo hồ sơ hoặc cấp token. Mỗi lần mở mới đều kiểm tra lại; trở về app từ nền/BFCache dùng Firebase token có kiểm tra thu hồi để kiểm tra lại, không tin trạng thái lưu ở trình duyệt. Mua gói và nạp tự xác minh cũng kiểm tra ở API. Popup không có nút bỏ qua; Telegram lỗi hoặc bot thiếu quyền thì không cho qua bước kiểm tra. Quản trị viên đăng nhập bằng email vẫn dùng trang admin hiện tại.

Trạng thái `member`, `administrator`, `creator`, hoặc `restricted` có `is_member=true` được chấp nhận. `left`, `kicked`, yêu cầu tham gia đang chờ hoặc trạng thái không xác định bị chặn. `gcwTelegramMembership/{uid}` lưu lần kiểm tra, từng tham gia, lần phát hiện rời/tham gia lại. Việc phát hiện rời dựa trên lần kiểm tra mới; không có lịch quét nền toàn bộ thành viên. Nếu đã từng được xác nhận tham gia rồi rời nhóm, popup yêu cầu tham gia lại. Dữ liệu ví/hợp đồng không bị xóa khi rời nhóm.

Backend ghi marker hoa hồng và kiểm tra nhóm bằng Firebase Admin. Không thay đổi Firestore rules cho bản này; quyền đọc/ghi trực tiếp Firestore vẫn theo quy tắc hiện tại. Membership gate chặn đăng nhập mới, giao diện Mini App và các API nêu trên; không phải biện pháp thu hồi tức thì mọi Firebase ID token đã cấp trước đó.


## Nạp theo mốc gói và quyền rút theo gói đang hoạt động

Đơn nạp mới phải chọn `packageId` từ danh mục, gồm gói 7, 15 và các mức hiện có (gói đặc biệt theo thời gian mở bán). Server kiểm tra giá, tình trạng và ngày mở bán; giữ nguyên mốc 10/12 cho các gói thường. Không chấp nhận số nạp tùy ý. Giá/lịch trả được chốt vào đơn nạp để không thay đổi quyền lợi của đơn đã tạo khi danh mục được chỉnh sau đó.

Sau khi USDT BEP20 đủ xác nhận, một transaction duy nhất ghi TXID, biên nhận, hợp đồng, gói sở hữu, thống kê tiền đã thanh toán và hoa hồng mua gói 10/3/2. Số dư khả dụng của người mua giữ nguyên. Lịch kỳ đầu tính từ lúc kích hoạt đã xác minh. Phần lẻ đối chiếu vẫn hiển thị trước khi chuyển; chỉ cấp gói có giá niêm yết, không cộng số tiền chuyển vào ví. Bot thông báo rõ đã kích hoạt gói thay vì báo cộng tiền vào số dư. Đơn cũ không có snapshot gói vẫn được xử lý theo điều kiện cộng ví cũ; không đổi nghĩa giao dịch đang chờ trước bản cập nhật.

Mỗi đơn gói đang chờ giữ một suất bằng `gcwInvestmentState.depositReservation`, chưa cấp hợp đồng/gói sở hữu. Các đường mua bằng số dư, duyệt đơn cũ và cấp gói tặng đều tính suất giữ này trong giới hạn 3 gói. Đơn hết hạn chỉ giải phóng suất sau khi quét blockchain đủ qua hạn thanh toán và không tìm thấy khoản chuyển hợp lệ. Mở lại Ví → Nạp và kiểm tra đơn cũ để tiếp tục quét; chưa có quét nền khi mọi người đóng app.

Quyền rút không còn yêu cầu đã nạp hoặc đã mua gói trả phí. Cần một hợp đồng đúng chủ tài khoản, nằm trong state.active, status active, còn kỳ trả và chưa hết thời hạn. Gói thưởng mời 25 bạn bè sau khi được kích hoạt đủ điều kiện như các gói khác. Chỉ có quà chưa kích hoạt, gói paused/completed/revoked, hoặc chỉ có lịch sử mua gói thì chưa đủ điều kiện. Số dư và hạn mức rút, rà soát ví trùng vẫn áp dụng.

Yêu cầu rút chứa `activeContractId`; Firestore kiểm tra đúng hợp đồng này để tránh vượt giới hạn số lần đọc. Bản `firestore.rules` mới là bắt buộc. Các thao tác giữ tiền, ngày rút và yêu cầu phải ghi trong cùng transaction; quy tắc đối chiếu các bản ghi và chặn tạo yêu cầu nạp ví theo client cũ. Kiểm thử emulator bao gồm rút bằng gói thưởng không nạp tiền, trạng thái không hợp lệ, giả mạo số dư/ngày rút, rút trùng và điều kiện rà soát ví trùng.

Xuất bản quy tắc là bước production riêng sau khi duyệt thay đổi, không tự xuất bản trong mỗi Vercel build. Chỉ merge/triển khai bản này cùng với việc xuất bản đúng `firestore.rules` trong PR; chưa đổi quy tắc production chỉ bằng việc tạo PR.

Kiểm thử cô lập (không dùng dự án thật): chạy Firestore Emulator với `firestore.rules` và project demo-goldcoinwind-tests, rồi:
```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:14985 node --test test/withdraw-rules-emulator.mjs test/bep20-emulator.mjs
```


## Bỏ bill nạp cũ

Bill hết hạn hoặc đã xác nhận có nút **Bỏ bill cũ** ở đầu phần đơn nạp. API `dismiss` xác minh đúng chủ tài khoản, lưu dấu ẩn và dọn con trỏ đơn đang chờ; không xóa đơn, TXID, sổ ví hoặc hợp đồng. Client bỏ con trỏ localStorage và không tự hiện lại bill đã ẩn khi mở app trên cùng hoặc thiết bị khác.

Bill còn hạn không được bỏ bằng nút này. Bill gói đã hết hạn nhưng còn giữ suất phải quét hết cửa sổ thanh toán trước khi giải phóng; nếu tìm được khoản chuyển hợp lệ thì vẫn kích hoạt gói và gửi thông báo trước khi ẩn bill. Bill nạp ví cũ không giữ suất có thể bỏ ngay mà không cần truy vấn RPC. Dọn bill không đặt lại thời gian chờ tạo đơn mới; giới hạn kiểm tra/tạo đơn và dấu đối chiếu TXID vẫn được giữ. Không cần đổi Firestore rules.

## Chi tiết gói, điều kiện rút và tra cứu TXID

Thẻ gói sở hữu hiển thị lịch từ hợp đồng đã chốt: ngày kích hoạt, kỳ chưa thanh toán tiếp theo, ngày kết thúc lịch, tiền đã nhận và phần còn lại. Hợp đồng cũ giữ lịch cũ; phần hiển thị không thay đổi cách tính hoặc tự tạo khoản trả mới.

Màn rút theo dõi hạn mức ngày trực tiếp, giải thích điều kiện gói đang hoạt động, số dư khả dụng, tiền đang giữ và hạn mức còn lại. Tiền giữ không bị trừ lần thứ hai khỏi số dư khả dụng. Một yêu cầu đang chờ duyệt chỉ là thông tin, không chặn yêu cầu khác nếu còn đủ điều kiện. Giao dịch máy chủ và Firestore rules vẫn quyết định kết quả cuối cùng.

Tra cứu TXID trong Ví → Nạp chỉ tìm bill của tài khoản đã xác thực, kể cả bill đã ẩn. Có thể nhập thêm mã bill. Các bước gồm tìm giao dịch, khớp bill và ghi nhận gói/khoản nạp; chưa đủ xác nhận không được báo thành công. Tra cứu dùng lại kiểm chứng USDT BEP20 và transaction chống xử lý trùng hiện có; không chấp nhận TXID làm bằng chứng tự thân. Bill đã đóng và giải phóng suất cần admin đối soát, không tự mở lại. Không có quét nền cho tra cứu; bấm tra cứu lại để cập nhật xác nhận. Không đổi Firestore rules cho ba tính năng này.


## Giftcode theo đợt tạo

Mỗi lần bấm tạo giftcode (mã tự đặt hoặc 1–100 mã ngẫu nhiên) dùng một `batchId` UUID từ mã thao tác admin. Gửi lại cùng thao tác trả về cùng danh sách, không tạo đợt mới. Trang admin hiển thị mã đợt bên cạnh từng giftcode.

Mỗi mã vẫn chỉ dùng một lần trên toàn hệ thống. Với các đợt mới, mỗi tài khoản chỉ được nhận một mã trong đợt đó; đợt khác được nhận tiếp. Transaction đọc và tạo dấu nhận tại `gcwPlayers/{uid}/giftBatches/{batchId}` cùng lúc khóa mã, cộng thưởng và ghi ledger. Firestore rules bắt buộc dấu nhận đúng tài khoản/đợt/mã, không cho sửa hoặc xóa dấu; hai thiết bị không thể nhận hai mã cùng đợt. Mã lỗi/hết hạn/tắt không chiếm lượt. Nhập lại chính mã đã nhận không cộng thêm tiền.

Mã cũ chưa có `batchId` giữ nguyên điều kiện cũ, không tự gom hoặc thay đổi lịch sử nhận thưởng. Không đổi số tiền thưởng, hoa hồng hay điều kiện rút. Phải xuất bản đúng `firestore.rules` của bản cập nhật trước khi sử dụng tạo mã theo đợt; không gắn xuất bản quy tắc vào các build thường xuyên.

Kiểm thử quy tắc cô lập:
```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:14987 node --test test/giftcode-rules-emulator.mjs
```


## Khôi phục giới hạn cho code cũ và xóa toàn bộ mã

Code cũ được gom theo danh sách `codes` trong audit `giftcode-create`. Nếu thiếu audit, dùng đúng admin tạo và timestamp máy chủ (cả giây/nanosecond) của lần tạo. Nhóm không xác định hoặc có lịch sử mâu thuẫn phải dừng để đối soát, không cho người chơi bỏ qua giới hạn. Quy tắc mới từ chối nhận code chưa có đợt. Tiện ích một lần `scripts/upgrade-legacy-giftcodes-once.mjs` kiểm tra commit, SHA256 quy tắc cũ/mới, xác thực nhóm trước khi xuất bản và tạo dấu nhận cho người từng nhận mã. Không thay đổi số dư, ledger hoặc thu hồi tiền đã cộng trước đây; có thể chạy lại an toàn. Không cấu hình tiện ích này làm build thường xuyên.

Admin có nút **Xóa tất cả code**, cần nhập `XÓA TẤT CẢ` trước khi thực hiện. Nút xử lý toàn bộ collection, không chỉ 250 dòng đang xem, chia transaction 4 mã để tuân thủ hạn mức đọc của Firestore rules và ghi audit từng phần. Chuyển nguyên bản mã đã dùng/chưa dùng vào `gcwGiftcodeArchive` trong cùng transaction rồi xóa khỏi danh sách hoạt động; giao diện từ chối tái tạo tên mã đã lưu trữ. Giữ nguyên số dư, ledger và dấu nhận theo đợt. Nếu mất mạng giữa chừng, các phần đã xóa vẫn có audit; bấm lại để xóa phần còn lại. Chỉ admin được xóa. Việc triển khai tính năng không tự xóa mã.

Trang `goldcoinwind.xyz` chạy GitHub Pages từ `main`, còn Mini App chạy Vercel từ `codex/telegram-mini-app`. Cần cập nhật phần giftcode ở cả hai nhánh để tránh trang admin cũ tạo mã thiếu `batchId` và bị từ chối quyền. Các phần ngoài giftcode của website cũ giữ nguyên.


## Rút USDT BEP20 tự động bằng ví riêng

Ví ký cố định: `0xc339da74db985998bf578fc107770de5edc39d06` (ví MetaMask chi trả riêng, không đổi địa chỉ nhận nạp Binance), chain 56, USDT `0x55d398326f99059ff775485246999027b3197955` (18 decimals). Khóa nằm trong Sensitive Production variable `WITHDRAWAL_PRIVATE_KEY`, không xuất hiện trong HTML, mã Git, log hoặc response API. Server từ chối khóa khác địa chỉ này. `AUTO_WITHDRAW_ENABLED` mặc định false; không ký/gửi khi chưa bật. Duy trì USDT và BNB trong ví. Không dùng cùng ví ký cho chuyển đi ngoài hệ thống khi auto đang hoạt động vì sẽ cạnh tranh nonce; nếu phát hiện nonce đã bị dùng nhưng chưa tìm thấy đúng giao dịch, hệ thống giữ tiền để đối soát, không tạo lệnh trả thứ hai.

Để cấu hình: Vercel → goldcoinwind-telegram → Settings → Environment Variables → thêm key dưới Production/Sensitive; giữ cờ false rồi redeploy. Admin → Nạp/rút & ví → **Kiểm tra rút tự động** để xem khóa có khớp địa chỉ, USDT và BNB (không trả khóa). Khi cấu hình đã được xác minh và sẵn sàng chi trả thật, đổi cờ thành true, redeploy, rồi bấm kiểm tra lại để khởi động vòng phục hồi nền. Hàng đợi Vercel Queues cần hoạt động; lỗi khởi động hàng đợi chặn giữ tiền của yêu cầu mới. Không có giao dịch chi trả thật trong kiểm thử tự động hoặc triển khai mặc định tắt.

Yêu cầu mới đi qua `/api/withdrawals`, dùng Firebase ID token đã kiểm tra thu hồi và kiểm tra nhóm Telegram. Server tự đọc gói đang hoạt động, số dư, hạn mức 2–2000/lượt và tối đa 5000/ngày, cùng hạn mức admin; không nhận số dư/UID/proof từ client. Giữ tiền và ghi private outbox trong một transaction. Yêu cầu auto có status processing, ngăn đường duyệt tay cũ xác nhận đồng thời bằng Firestore rules hiện có. Yêu cầu cũ tiếp tục thủ công; ví trùng từ 3 tài khoản tiếp tục quy trình rà soát hiện tại, không tự bỏ qua.

Worker `api/payment-worker.mjs` đăng ký queue/v2beta, xử lý ngay theo từng yêu cầu, kiểm tra xác nhận lại sau khoảng 3 giây và có tick phục hồi 30 giây. Tick được đặt trước khi nhận giữ tiền và trước khi quét outbox. Khi bật, worker cũng kiểm tra khoản nạp đang chờ bằng bộ xác minh cũ, nên thành viên không phải giữ app mở. Hệ thống không cam kết thời gian blockchain cố định: phải đủ 12 xác nhận canonical mới ghi trả thành công.

Một ví dùng lease và bộ đếm nonce/reservation chung trong Firestore. Giao dịch raw đã ký được lưu trong `gcwPayouts` trước khi broadcast; retry chỉ gửi lại đúng bytes/hash/nonce. USDT và gas cho các giao dịch chưa hoàn tất được dự trữ để không ký quá số dư. Private outbox và wallet state không được client hoặc admin trình duyệt đọc qua Firestore rules. Chỉ sau receipt đúng hash, token, người gửi, người nhận, số tiền và 12 xác nhận mới giảm held, tăng withdrawn và ghi audit/ledger/transfer một lần. Revert đã đủ xác nhận mới tự hoàn số dư và hạn mức ngày. Timeout, receipt bất thường hoặc nonce không rõ không tự hoàn hay ký lệnh thay thế.

Tắt cờ dừng nhận lệnh auto mới và ký/broadcast mới. Lệnh đã có raw vẫn được theo dõi; receipt đã xác nhận vẫn được đối soát. Không tự chuyển đơn đã ký về duyệt tay hoặc hoàn tiền khi chưa xác định kết quả. `reconcile` cần đối soát trực tiếp trên blockchain; không sửa nonce/raw hoặc tự tạo yêu cầu thay thế. Thiếu thanh khoản hoặc gas vượt trần để chờ, không báo đã trả. Các trần tùy chọn `WITHDRAWAL_MAX_GAS_PRICE_WEI` và `WITHDRAWAL_MAX_GAS_FEE_WEI` chỉ giới hạn chi phí BNB; không khấu trừ phí USDT người rút.

Không đổi Firestore rules cho bản này. Kiểm thử local:
```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:14991 node --test test/withdrawals-emulator.mjs
```


## Gửi poster tiếng Anh lúc ra mắt

Chiến dịch cố định `launch-en-20261210` bắt đầu lúc 00:00 ngày 10/12/2026 UTC+1 = 23:00 ngày 09/12/2026 UTC. Ảnh được lưu nguyên bản tại `assets/launch-poster-en-3c2126a7.png`, SHA256 `3c2126a7acf2f8a73e3782aabf7e6072c795c6b923a9744d56e0e4cf2d8445b0`. Bot chính @GoldCoinWin_bot gửi sendPhoto kèm nút mở Mini App. Không gửi thử ảnh quảng bá trước giờ hẹn.

Webhook lưu riêng chat private đã dùng /start, /help hoặc /open vào `gcwBotSubscribers`. Tiện ích một lần `scripts/schedule-launch-poster-once.mjs <pinned-commit>` xác minh bot, môi trường, commit và checksum ảnh, bổ sung tài khoản tg-ID có sẵn trong app nhưng không bật lại contact đã chặn bot, rồi đặt lịch vào Vercel Queues. Tiện ích không là build hook thường xuyên. Telegram không cung cấp danh sách lịch sử toàn bộ người đã Start: người chỉ Start trước khi có registry và chưa mở app không thể tự truy hồi; cần tương tác lại để được ghi nhận.

Worker riêng `gcw-launch-announcement` độc lập với cờ tự động rút. Có kiểm tra giờ hẹn tại cả dispatch và deliver, đóng băng người nhận đủ điều kiện tại thời điểm gửi, giới hạn lịch phát khoảng 20 người/giây và theo retry_after khi Telegram trả 429. Bắt đầu vào giờ hẹn, không hứa mọi tài khoản nhận đồng thời. Gửi được lưu theo campaign/chat, không tạo chiến dịch mới khi retry. Timeout hoặc kết quả không rõ để uncertain và không tự gửi lại, tránh tin trùng; 403/chat không tồn tại thì skipped và tắt contact. Sau cùng ghi các số liệu sent/skipped/failed/uncertain. Không đọc hoặc thay đổi số dư, giao dịch hay private key của ví.

`GET /api/broadcast-status` chỉ trả lịch và thống kê tổng hợp, không trả chat ID, token hay dữ liệu cá nhân. Trạng thái completed nghĩa là mọi người nhận trong danh sách đã có kết quả cuối, không nhất thiết tất cả đã nhận: phải xem từng bộ đếm. Các collection điều phối và deliveries chỉ server truy cập theo rules mặc định từ chối; không thay Firestore rules.
