# Roblox Signup Lab — 0.2.0

Extension Chrome/Edge Manifest V3, giao diện sáng gồm hai tab **Tạo tài khoản** và **Nhật ký**. Bản này chuyển đăng ký sang **tab Roblox chính thức**, không còn gửi signup trực tiếp từ trang extension.

**CAPTCHA do người dùng hoàn tất trong tab Roblox. Không có bộ tự giải, giả tín hiệu hoặc replay token. Chưa xác minh tạo tài khoản thật thành công.**

## Cài và sử dụng

Yêu cầu: Node.js >=22 để chạy tests/build; Chrome >=120 hoặc Edge Chromium tương ứng. Không có dependency ngoài.

```text
cd C:\Data\roblox-maker
npm test
npm run build
```

1. Vào `chrome://extensions` hoặc `edge://extensions`, bật Developer mode và Load unpacked thư mục `C:\Data\roblox-maker\dist`.
2. Nếu đã cài bản cũ: Reload extension, chấp nhận quyền truy cập `https://www.roblox.com/*` nếu trình duyệt yêu cầu. Đóng giao diện cũ và mở lại từ biểu tượng extension.
3. Trong tab **Tạo tài khoản**, tải/đọc điều khoản, nhập username, mật khẩu, ngày sinh thực tế và giới tính tùy chọn; xác nhận đồng ý.
4. Bấm **Mở Roblox và đăng ký**. Tool mở một tab Roblox mới, chờ form, điền thông tin và bấm nút đăng ký đúng một lần nếu trang cho phép.
5. Nếu trang hiện CAPTCHA hoặc yêu cầu bổ sung, tự hoàn tất trong **chính tab Roblox được tool mở**. Không mở một tab độc lập khác để tiếp tục phiên này.
6. Tab giao diện tiếp tục nhận trạng thái. Chỉ báo API thành công khi observer ghi nhận response signup 2xx có `userId` nguyên dương; không suy ra từ modal đóng hoặc trang đổi URL.
7. Tab **Nhật ký** có bảng sự kiện, bộ đếm, Xuất JSON và Xóa log. Chuyển tab nội bộ không mất form hoặc dừng job.

Đừng tạo tài khoản thử ngoài ý muốn: nút đăng ký thực sự có thể tạo tài khoản và trang Roblox có thể tự đăng nhập tài khoản đó trong profile đang dùng. Nếu profile đang đăng nhập và không có form, tool dừng; không tự logout, xóa cookie hoặc đổi tài khoản.

## Cơ chế bản 0.2.0

- `official-client.js`: UI tạo tab, đợi content script sẵn sàng, gửi input qua extension messaging, nhận progress với kiểm tra extension ID, tab ID, top frame, origin và run ID.
- `signup-content.js` (ISOLATED): kiểm tra đầu vào, tìm form theo selector đã quan sát trong source, dùng native setter + input/change events, giữ nguyên validation của Roblox. Không ép-enable nút bị khóa, không click CAPTCHA, không tự retry signup. Nếu layout/flow khác thì dừng để người dùng xem tab.
- `signup-observer.js` (MAIN): quan sát **chỉ response của POST `https://auth.roblox.com/v2/signup`** qua fetch/XHR. Không đọc request body, không sửa request/response, không xử lý token CAPTCHA. Chỉ gửi status, phân loại challenge/CSRF và userId nguyên dương ra bridge; không gửi response body thô.
- `official-target.js`: khu vực cấu hình selector/origin/timeout phụ thuộc build. Nguồn selector: bundle ReactLanding được định danh trong `docs/captcha-research.md`; runtime hiện tại chưa xác minh.
- `core.js`: giữ helper validation, log và API client cũ phục vụ tests/chẩn đoán. UI chỉ dùng API client để tải điều khoản, **không gọi `client.signup` nữa**.

Khi gặp challenge, trạng thái là `WAITING_FOR_USER`: tiếp tục theo dõi signup do client Roblox quản lý. Không dùng response captcha hoặc callback UI làm bằng chứng thành công.

### Dừng, timeout, thay đổi trang

- Thời gian chờ content script 45 giây; chờ form 30 giây; chờ validation cho phép gửi 15 giây; tổng theo dõi tối đa 10 phút.
- Nút Dừng ngừng theo dõi, gửi lệnh dừng điền chưa hoàn tất và xóa ô mật khẩu còn truy cập được. Content script cũng tự dừng sau tối đa 10 phút để không giữ trạng thái vô hạn nếu UI biến mất.
- Không thể thu hồi request đã đến máy chủ. Dừng/timeout không khẳng định đăng ký thất bại; kiểm tra tab Roblox trước khi gửi lại.
- Đóng tab Roblox sẽ báo chưa xác nhận kết quả. Đóng/reload tab UI sẽ mất log và ngừng phiên theo dõi; giữ UI mở trong lúc xác minh.
- Navigation/reload có thể làm mất observer của request đang chạy. Tool không báo thành công chỉ vì navigation và không tự gửi lại; có thể cần xác minh kết quả thủ công.
- Không tự đóng tab Roblox hoặc logout sau job, vì trang có thể đã tạo/đăng nhập tài khoản.

## Bảo mật và giới hạn của log

- Không lưu credentials vào storage hoặc URL; input chỉ truyền bằng extension messaging đến tab official. Không truyền mật khẩu qua `window.postMessage`.
- Mật khẩu trên UI được xóa khi báo đã điền form hoặc khi kết thúc job. Content script bỏ bản sao input sau thao tác; khi dừng cố gắng xóa ô mật khẩu trên trang. JavaScript không bảo đảm xóa sạch mọi bản sao khỏi RAM/React state.
- Thông tin tài khoản được gửi đến Roblox qua chính form của Roblox và có thể chịu tác động từ trang/extension khác trong profile. Không dùng profile không đáng tin cậy.
- UI chỉ xin host permission cho `www.roblox.com`, `auth.roblox.com` và `apis.roblox.com`; không xin quyền cookies, debugger, storage hoặc truy cập mọi website.
- Có content script ở MAIN world để quan sát fetch/XHR: trang có thể can thiệp script/bridge. Sự kiện là chẩn đoán do ngữ cảnh trang báo lại, **không phải chứng thực độc lập chống trang giả mạo**. Runtime không dùng sự kiện bridge để cấp quyền, chạy lệnh hoặc gửi request đặc quyền tùy ý.
- Log tối đa 500 dòng, chỉ lưu trong tab. Không ghi username, ngày sinh, mật khẩu, cookie, token, nonce, chữ ký, challenge ID/metadata hoặc raw error/body. File JSON xuất gồm version, run ID, bước, status và thời gian.
- Loại challenge chỉ ghi `captchav2`, `unknown` hoặc `missing`; không ghi giá trị header bất kỳ. Không tải telemetry riêng.

## Kiểm thử và trạng thái xác minh

`npm test` chạy offline với mock fetch, mock Chrome messaging và DOM nhỏ. Bao phủ API client cũ; session official, chờ CAPTCHA rồi nhận success, lọc sender/frame/tab/run, hủy/timeout/đóng tab, phản hồi không xác định, fetch/XHR observer không đổi response, không đọc body gửi, điền form theo selector, không ép nút disabled, và UI tabs/log không lộ bí mật.

`npm run build` kiểm tra cú pháp, manifest/content-script entries và DOM IDs; copy đúng 10 file runtime vào `dist`, không copy HAR/source tải về/dữ liệu cá nhân.

Kết quả trên Node.js v26.13.0: **24/24 test đạt**, `npm run build` exit code **0**. Đã thử mở lại `https://www.roblox.com/` trong browser Orca khi kiểm tra bản 0.2.0: vẫn trả trang lỗi `chrome-error://chromewebdata/`, không có form để thử trên target. Đã đóng tab kiểm tra; không gửi signup thật.

**Không coi mocks là bằng chứng React/form hiện tại tương thích.** Trang chủ Roblox đã không tải được trong môi trường điều tra trước (fetch thất bại và browser ra `chrome-error://chromewebdata/`). Chưa quan sát signup/CAPTCHA thành công thực tế, chưa chứng minh schema success với một response thành công từ tài khoản thật. Nếu trang hiện flow/selector khác, cần dữ liệu DOM/source hiện hành đã lọc bí mật để chỉnh cấu hình.

## Báo cáo và nguồn

- `docs/captcha-research.md`: điều tra captchav2/PX, phân biệt 403 block config và challenge; mô tả client cũ 0.1.1 trước khi đổi kiến trúc.
- `resources/roblox-research/evidence.json`: URL, timestamp thu thập và SHA-256 của ba bundle CDN, trùng HAR.
- Tái thu thập: `node scripts/inspect-public-roblox.js` (chỉ GET; không tạo tài khoản).
- HAR nguồn SHA-256: `e553f343512071292f55c66833d1f9171f65422b8117e08ae8f07155c8a18a6b`. Không chia sẻ HAR thô vì có thể chứa bí mật.
