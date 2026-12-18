# Kết quả kiểm tra CAPTCHA/challenge Roblox

## Kết luận

Trong đúng bản client đã có trong HAR, luồng đăng ký bị chặn bởi **Generic Challenge loại `captchav2`**. Module này dùng client/sensor và giao diện xác minh thuộc hệ sinh thái PerimeterX/HUMAN (miền `px-cloud.net`, `px-cdn.net`). Có nhánh xử lý nền và nhánh hiện **Press and Hold / Hold to Confirm**. Máy chủ quyết định chấp nhận, không phải chỉ dựa vào callback thành công ở UI.

Đây là kết luận về các bundle có hash xác định bên dưới, không phải khẳng định mọi người dùng/phiên bản Roblox đều chạy cùng CAPTCHA. Không thu được source backend hoặc quy tắc chấm điểm máy chủ.

## 1. Những gì đã thực sự chạy

Công cụ: Node.js v26.13.0, built-in fetch, SHA-256; Orca embedded browser. Không dùng cookie HAR, không gửi signup, không gửi challenge/continue/captcha, không chạy JavaScript đã tải trong Node.

Thu thập bằng:

```text
cd C:\Data\roblox-maker
node scripts/inspect-public-roblox.js
```

Kết quả chi tiết: `resources/roblox-research/evidence.json`; `checkedAt` tự ghi bởi máy: `2026-12-18T06:43:42.339Z`.

| Kiểm tra trực tiếp | Kết quả |
| --- | --- |
| GET auth metadata | 200, 405 byte |
| GET điều khoản signup | 200, 945 byte |
| GET CoreUtilities từ CDN theo URL trong HAR | 200, SHA-256 trùng nội dung HAR |
| GET Challenge từ CDN theo URL trong HAR | 200, SHA-256 trùng nội dung HAR |
| GET ReactLanding từ CDN theo URL trong HAR | 200, SHA-256 trùng nội dung HAR |
| GET homepage bằng Node | fetch TypeError sau khoảng 10 giây |
| Mở homepage bằng Orca browser | `chrome-error://chromewebdata/`, không lấy được DOM đăng ký |

Do không tải được homepage, **chưa xác nhận trang hiện tại đang chọn chính các bundle này**. CDN còn phục vụ bundle không chứng minh đó là bản mới nhất. Không có live test tạo tài khoản hoặc hoàn tất CAPTCHA.

## 2. Nguồn và build định danh

HAR SHA-256:

```text
e553f343512071292f55c66833d1f9171f65422b8117e08ae8f07155c8a18a6b
```

Nguồn client đã tải trực tiếp và lưu dạng `.txt` để không vô tình chạy:

- `resources/roblox-research/CoreUtilities.public.js.txt`
  - URL: https://js.rbxcdn.com/c11860ae9325b054f1f95b3a6af8ff3d98ea2c168c9dc7301eec778d456c1b9e-CoreUtilities.js
  - SHA-256: `ee7642d2d59327d4d5909ed382b08a1cedbb2250ce00c1163cf57075cf7b1eb7`
- `resources/roblox-research/Challenge.public.js.txt`
  - URL: https://js.rbxcdn.com/594475027a591d41f1e35fd64356f67161e5cf39df0648b5aa5c7c5b5d6ae932-Challenge.js
  - SHA-256: `21ac7c06d0c1682a446153f0390190825b9b42678e1cdd6cf6107a56e8332139`
- `resources/roblox-research/ReactLanding.public.js.txt`
  - URL: https://js.rbxcdn.com/e5e3e0123326a025bdf1aac5f5ba22194a0692a0fc462e43dc587c0e0ff2765b-ReactLanding.js
  - SHA-256: `c09be6fcb94144e6e7cf46a8f1725adac6a3d3a45b8a38ecf68cc1a5e35a0b39`

Các bản `*.har.js.txt` có cùng hash. Tên rút gọn/minified trong source không được coi là API công khai ổn định.

## 3. Luồng quan sát được

```text
API đăng ký yêu cầu challenge
          ↓
Generic Challenge client nhận loại + dữ liệu phiên
          ↓
Module captchav2 khởi tạo sensor trong ngữ cảnh trình duyệt
          ↓
Máy chủ đánh giá trạng thái xác minh
          ├─ Chấp nhận → hoàn tất challenge theo luồng client
          └─ Chặn → trả cấu hình hiển thị thành phần tương tác
                         ↓
                 Press and Hold / Hold to Confirm
                         ↓
                 Máy chủ kiểm tra lại kết quả
                         ↓
                 Tiếp tục luồng gốc nếu hợp lệ
```

### Bằng chứng trong source

Offset dưới đây là **chỉ số ký tự UTF-16 bắt đầu từ 0 trong nội dung file**, không phải byte offset, RVA hoặc địa chỉ runtime. Có thể tái kiểm tra bằng `String.indexOf` với chuỗi tìm tương ứng; hash phải khớp trước khi so offset.

| File | Chuỗi / offset | Quan sát |
| --- | --- | --- |
| CoreUtilities | `rblx-challenge-id`, 252339 | Có lớp middleware Generic Challenge riêng với trạng thái invalidated/abandoned/loadfailed |
| CoreUtilities | `interceptChallenge`, 392031 | Lỗi API có thể chuyển sang thành phần xác minh thay vì kết thúc như HTTP error thông thường |
| Challenge | `captchav2`, 651185 | Generic Challenge có loại CAPTCHA_V2; đồng thời có các loại challenge khác |
| Challenge | `/v2/captcha`, 96241 | Request service CAPTCHA dùng browser credentials; có parser phản hồi block riêng |
| Challenge | `e5=function`, 96363 | Block config có nguồn client/script và định danh phiên; cấu hình không phải bằng chứng đã xác minh |
| Challenge | `m4=`, 318707 | Khai báo sensor từ miền PX và các thành phần captcha-v2 |
| Challenge | `m7=function`, 319231 | State machine gồm completed, invalidated, abandoned và trạng thái hiển thị modal |
| Challenge | vùng 324300–327500 | Có nhánh máy chủ chấp nhận, nhánh 403 parse block để hiển thị UI, nhánh 404 session-not-found; UI dùng `PressAndHold` / `HoldToConfirm` |
| ReactLanding | `secureAuthenticationIntent`, 221892 | Chữ ký đăng ký là lớp riêng, không thay thế challenge |

Không có bằng chứng rằng giả callback, có cookie bất kỳ hoặc chỉ trả HTTP 200 giả ở client sẽ được máy chủ chấp nhận. Không triển khai hay kiểm thử giả mạo các kết quả này.

### Bằng chứng trong HAR, entry index bắt đầu từ 0

- **440:** signup trả 403, header type `captchav2`.
- **452:** `/challenge/v1/continue` trả 200 nhưng request thuộc loại **`chef`**, response type rỗng. Không được dùng entry này để kết luận captchav2 đã qua; tương quan chính xác giữa các challenge chưa được chứng minh trong báo cáo này.
- **464:** `/v2/captcha` trả 403, body có cấu hình client/script/phiên phù hợp parser block trong source. Vì vậy 403 ở endpoint này có ý nghĩa chuyên biệt: client có thể dùng phản hồi để dựng UI, không phải chỉ retry request vô hạn.
- Sau đó có tải tài nguyên PX/CAPTCHA. Không có signup thành công trong HAR.

Lưu ý phân biệt: 403 signup ban đầu yêu cầu challenge; 403 captcha tiếp theo có thể chuyển trạng thái sang UI tương tác. Không nên gom mọi 403 thành lỗi CSRF hoặc coi mọi 200 trung gian là hoàn tất đăng ký.

## 4. Vì sao extension hiện tại dừng

Client hiện tại là API probe có giao diện, chưa phải triển khai Generic Challenge runtime:

1. Nó chỉ nhận header rồi báo `CHALLENGE_REQUIRED`; không có sensor hoặc UI xác minh chính thức.
2. Nó dùng `credentials: omit`; source captcha dùng browser credentials và kiểm tra trạng thái trình duyệt. Hai ngữ cảnh không tương đương. Chuyển sang `include` đơn lẻ chưa được chứng minh là giải pháp.
3. Origin `chrome-extension://…` khác `https://www.roblox.com`. Dữ liệu phiên/cookie không tự chuyển ngữ cảnh chỉ bằng cách mở một tab mới.
4. Manifest của extension dùng `script-src 'self'`. Trang extension MV3 không phải chỗ để trực tiếp tải các script CAPTCHA từ xa theo cách trang Roblox đang làm.
5. Callback hoặc bước trung gian thành công vẫn cần được máy chủ xác nhận, sau đó mới xác nhận kết quả đăng ký.

Tài liệu Chrome đã đối chiếu:

- https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- https://developer.chrome.com/docs/extensions/develop/migrate/improve-security

Không đổi CSP, thêm iframe hoặc sao chép bundle vào extension trong lần điều tra này. Những cách đó không tự chứng minh runtime/cookie/provider chấp nhận origin khác.

## 5. Hướng xử lý phù hợp cho tool

### Khuyến nghị: đăng ký/xác minh trong trang Roblox chính thức

- Extension giữ vai trò điều khiển và hiển thị log.
- Bước đăng ký và challenge bắt đầu trong cùng tab/ngữ cảnh Roblox, để client chính thức quản lý sensor, phiên và thành phần tương tác.
- Nếu hệ thống chính thức tự chấp nhận xác minh nền thì ghi nhận kết quả thực tế; đây không phải bộ tự giải CAPTCHA.
- Nếu hiện Press and Hold hoặc yêu cầu xác minh khác, người dùng hoàn tất tại đó.
- Chỉ báo tạo tài khoản thành công khi có bằng chứng kết quả đăng ký; không suy ra từ việc modal đóng hoặc callback xuất hiện.
- Log chỉ lưu trạng thái như displayed/completed/expired/cancelled/failed và thời gian; không xuất token, cookie hoặc metadata challenge.

Đây là **thay đổi kiến trúc khỏi yêu cầu API-only ban đầu**, chưa triển khai và chưa xác minh runtime. Mở Roblox sau khi API extension đã bị challenge là một luồng độc lập, không tự tiếp tục request cũ.

### Nếu bắt buộc hoàn toàn API-only

Bằng chứng hiện có không thiết lập một giao diện công khai được hỗ trợ để ứng dụng bên ngoài tự hoàn tất challenge signup của Roblox. Không thể cam kết giải mọi CAPTCHA bằng cách thêm một endpoint hoặc một lần retry. Không xây sensor giả, replay phiên hoặc callback giả để bỏ kiểm tra.

## 6. Phần chưa kiểm chứng

- Quy tắc chấm điểm/risk, tuổi thọ và các thuộc tính ràng buộc phía máy chủ.
- Bundle được homepage hiện tại lựa chọn ở khu vực/ngữ cảnh của người dùng.
- Hoàn tất tương tác CAPTCHA, signup thành công, đăng nhập tài khoản mới.
- API/SDK chính thức dành cho extension bên ngoài tiếp tục một challenge signup đã tạo từ origin khác.

Lần điều tra này chỉ bổ sung script thu thập/bằng chứng/báo cáo; không thay đổi luồng runtime của extension và không tạo tài khoản thật.
