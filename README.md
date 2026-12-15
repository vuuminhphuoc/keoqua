# Kéo Qua

**Kéo một tấm ảnh liền mạch từ màn hình điện thoại này sang điện thoại kia, ngay trên trình duyệt.**
*Drag a photo seamlessly from one phone's screen onto another's, right in the browser.*

Tác giả / Author: **Phước** · [github.com/vuuminhphuoc](https://github.com/vuuminhphuoc) · [portfolio](https://vuuminhphuoc-portfolio.netlify.app)

Dự án phi lợi nhuận, mã nguồn mở (MIT), không quảng cáo, không theo dõi người dùng.
A non-profit, open-source (MIT) project with no ads and no tracking.

---

## Tiếng Việt

Lấy cảm hứng từ hiệu ứng kéo ảnh qua lại giữa hai điện thoại đặt cạnh nhau. Kéo Qua là một web app tĩnh, không cần cài đặt, chạy được trên cả Android và iPhone.

### Cách dùng

1. Mở trang trên hai điện thoại. Máy thứ nhất bấm **Tạo phòng**, máy thứ hai quét mã QR hoặc bấm **Vào phòng bằng mã** rồi nhập 4 số.
2. Đặt hai máy sát nhau, rồi vuốt một đường liền từ màn hình máy này sang màn hình máy kia (hoặc chạm cùng lúc một ngón vào mỗi máy, gần hai cạnh đang kề nhau). Hai máy sẽ biết máy kia nằm bên trái, phải, trên hay dưới, và lệch nhau bao nhiêu.
3. Giữ một ảnh khoảng nửa giây cho ảnh nổi lên, kéo về phía máy kia. Khi thẻ ảnh chạm mép, phần lòi ra hiện ngay trên máy kia.
4. Nhả tay ở mép, chạm vào ảnh trên máy kia để kéo tiếp, rồi thả ra. File gốc được gửi sang, bấm vào ảnh trong mục **Đã nhận** để lưu.

### Cách hoạt động

- **Kết nối:** WebRTC data channel nối thẳng hai máy (peer‑to‑peer). Việc bắt tay chạy song song hai đường: máy chủ miễn phí của [PeerJS](https://peerjs.com) (`0.peerjs.com`) và các relay Nostr công cộng qua [Trystero](https://github.com/dmotz/trystero). Đường nào nối được trước thì dùng, nên một đường hỏng thì vẫn còn đường kia. Ảnh không đi qua máy chủ nào của dự án.
- **Căn vị trí:** cạnh mà ngón tay rời máy A cho biết hướng của máy B, điểm rời và điểm chạm cho biết độ lệch giữa hai màn hình. Hai sự kiện phải cách nhau dưới khoảng 0,8 giây.
- **Thẻ vắt ngang:** lúc bắt đầu kéo, máy A gửi ngay một ảnh nhỏ. Sau đó máy đang giữ ngón tay gửi vị trí thẻ khoảng 60 lần mỗi giây, đã đổi sang toạ độ màn hình máy kia, nên máy kia vẽ đúng phần thẻ vượt qua mép.
- **Gửi file:** chỉ gửi file gốc khi thả tay trên máy nhận, chia thành từng mảnh 16 KB.

### Giới hạn

- Hai màn hình được coi là có cùng mật độ điểm ảnh (CSS px), nên kích thước thẻ có thể lệch nhẹ giữa hai máy khác nhau.
- Trên Android dùng điều hướng bằng cử chỉ, vuốt từ mép màn hình có thể bị hệ thống hiểu là "quay lại". Khi đó hãy chạm vào ảnh hơi lùi vào trong màn hình một chút, hoặc dùng nút **Chọn tay vị trí máy kia** lúc căn.
- Hai máy cần nối được với nhau. Cùng một Wi‑Fi thường nối thẳng được. Khác mạng (một máy 4G) hoặc Wi‑Fi chặn máy với máy thì cần máy chủ chuyển tiếp TURN, xem phần dưới.

### Hai máy cùng Wi‑Fi mà không nối được

Safari và Chrome giấu địa chỉ của máy trong mạng nhà sau một tên `.local`. Nhiều modem không chuyển tên đó giữa các máy, nên hai máy cùng Wi‑Fi vẫn không nối thẳng được. Khi đó app hiện nút **Cho phép nối trong Wi‑Fi**: app xin quyền micro một lần rồi tắt ngay (không ghi âm), vì có quyền này trình duyệt mới dùng địa chỉ thật. Máy vào phòng tự gọi lại để thử nối.

### Đường dự phòng qua máy chủ Kéo Qua

Nếu hai máy đã thấy nhau mà vẫn không nối thẳng được (khoảng 7 giây sau khi thấy nhau), ứng dụng tự chuyển sang đường dự phòng: dữ liệu đi qua hàm biên `/api/relay` (`netlify/edge-functions/relay.js`, chạy ở máy chủ gần người dùng, lưu tạm bằng Netlify Blobs ở Singapore). Mỗi máy có một hộp thư; thư bị xoá ngay khi máy kia lấy, và hàm `relay-clean` xoá thư bỏ quên sau 10 phút. Không cần cài gì thêm. Tin nhỏ (vị trí kéo) và dữ liệu ảnh đi hai làn riêng, máy chủ giữ yêu cầu tới khi có thư nên tin tới gần như ngay, và ảnh được gửi sớm từ lúc thẻ chạm mép máy kia. Dù vậy đường này vẫn chậm hơn nối thẳng. Bản Vercel và GitHub Pages dùng hàm của bản Netlify.

### Máy chủ chuyển tiếp (TURN)

Máy chủ TURN công cộng miễn phí (như OpenRelay) đã ngừng cho dùng tài khoản chung, nên ứng dụng lấy tài khoản TURN tạm thời từ hàm `/api/turn` (`netlify/functions/turn.mjs` và `api/turn.mjs`). Khoá bí mật nằm trong biến môi trường của Netlify/Vercel, không bao giờ gửi về trình duyệt. Bản GitHub Pages mượn hàm của bản Netlify hoặc Vercel.

Cài một trong hai (đặt ở cả Netlify và Vercel):

- **Cloudflare Realtime TURN** (miễn phí 1.000 GB): `CF_TURN_KEY_ID`, `CF_TURN_KEY_TOKEN`
- **Metered** (miễn phí 20 GB/tháng): `METERED_APP` (tên app, ví dụ `keoqua`), `METERED_API_KEY`

Trang `diag.html` kiểm tra máy chủ chuyển tiếp nào dùng được trên mạng của bạn.

### Bản dự phòng

Ứng dụng có ba bản giống hệt nhau:

- https://keoqua.netlify.app
- https://keoqua.vercel.app
- https://vuuminhphuoc.github.io/keoqua/

Trang chính tự kiểm tra từng bản (qua `health.json`) và nếu bản đang mở bị lỗi thì gợi ý chuyển sang bản khác. Service worker lưu ứng dụng trên máy, nên lần sau vẫn mở được khi máy chủ trục trặc hoặc mất mạng (nhưng cần mạng để nối hai máy). Mã phòng không gắn với tên miền: máy A mở bản Netlify, máy B mở bản Vercel vẫn vào chung phòng được.

### Chạy thử ở máy

Đây là trang tĩnh, không cần build. Chạy bất kỳ máy chủ tĩnh nào trong thư mục, ví dụ `npx serve .`, rồi mở bằng HTTPS (WebRTC cần HTTPS khi truy cập từ điện thoại).

---

## English

Inspired by cross‑phone drag effects where you push a photo off one screen and it appears on the phone lying next to it. Kéo Qua ("drag across" in Vietnamese) is a static web app: nothing to install, works on Android and iPhone.

### How to use

1. Open the page on two phones. On the first, tap **Tạo phòng** (create room). On the second, scan the QR code or tap **Vào phòng bằng mã** and type the 4‑digit code.
2. Put the phones side by side and swipe one continuous stroke from one screen onto the other (or touch both phones at once near the edges that face each other). Each phone learns where the other one is and how the screens are offset.
3. Long‑press a photo until it lifts, then drag it toward the other phone. As soon as the card touches the edge, the part that sticks out shows up on the other phone.
4. Let go at the edge, touch the card on the other phone to keep dragging, then release. The full file is sent; tap it under **Đã nhận** (received) to save it.

### How it works

- **Connection:** a peer‑to‑peer WebRTC data channel. Signaling runs over two paths at once: the free public [PeerJS](https://peerjs.com) server (`0.peerjs.com`) and public Nostr relays via [Trystero](https://github.com/dmotz/trystero). Whichever connects first wins, so one path failing doesn't stop pairing. Photos never pass through a server run by this project.
- **Calibration:** the edge where the finger leaves phone A gives phone B's direction, and the exit and entry points give the offset between the screens. Both events must happen within about 0.8 s.
- **Spanning card:** when a drag starts, A sends a small thumbnail right away. The phone that holds the finger then streams the card position about 60 times per second, already converted to the other phone's coordinates, so the other phone draws exactly the part that crossed the edge.
- **File transfer:** the original file is sent only when you release on the receiving phone, in 16 KB chunks.

### Known limits

- Both screens are assumed to have the same CSS pixel density, so the card can be slightly different in size on very different phones.
- On Android with gesture navigation, a swipe that starts at the screen edge may be taken as "back". Touch the card a little further in from the edge, or use the manual direction picker during calibration.
- The phones must be able to reach each other. On the same Wi‑Fi they usually connect directly. On different networks (one on mobile data) or a Wi‑Fi that blocks device-to-device traffic, a TURN relay is needed.

### Same Wi‑Fi but no connection

Safari and Chrome hide a phone's local address behind a `.local` name, and many home routers don't pass those names between devices, so two phones on the same Wi‑Fi may still fail to connect. The app then shows an **Allow Wi‑Fi connection** button that asks for microphone permission once and stops the mic right away (nothing is recorded); with that permission the browser uses real local addresses. The joining phone redials automatically.

### Fallback through the Kéo Qua server

If the phones can see each other but still can't connect directly (about 7 seconds after they find each other), the app switches to a fallback: data goes through the edge function `/api/relay` (`netlify/edge-functions/relay.js`, which runs at the edge location nearest the user, stored briefly in Netlify Blobs in Singapore). Each phone has a mailbox; a message is deleted as soon as the other phone reads it, and `relay-clean` removes anything left behind after 10 minutes. Nothing to set up. Small messages (drag position) and photo data travel in separate lanes, the server holds each request until a message arrives so it lands almost at once, and the photo starts sending as soon as the card touches the other phone's edge. It is still slower than a direct connection. The Vercel and GitHub Pages mirrors use the Netlify endpoint.

### TURN relay

Free public TURN credentials (such as OpenRelay's shared account) are no longer offered, so the app fetches short-lived TURN credentials from `/api/turn` (`netlify/functions/turn.mjs` and `api/turn.mjs`). The secret stays in the Netlify/Vercel environment and never reaches the browser. The GitHub Pages mirror borrows the Netlify or Vercel endpoint. Set either `CF_TURN_KEY_ID` + `CF_TURN_KEY_TOKEN` (Cloudflare Realtime TURN, 1,000 GB free) or `METERED_APP` + `METERED_API_KEY` (Metered, 20 GB/month free) on both hosts. `diag.html` shows which relays work on your network.

### Mirrors and fallback

The app is published as three identical mirrors (Netlify, Vercel, GitHub Pages, links above). The home screen health-checks each one via `health.json` and offers another mirror if the current one is down. A service worker caches the app so it still opens when a host is down or the phone is offline (pairing still needs a network). Room codes don't depend on the domain, so two phones on different mirrors can still pair.

### Run locally

Static files, no build step. Serve the folder with any static server (for example `npx serve .`) over HTTPS, since phones need HTTPS for WebRTC.

## Credits

- [PeerJS](https://github.com/peers/peerjs) (MIT) for WebRTC signaling.
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT) for the QR code.
- [Trystero](https://github.com/dmotz/trystero) by Dan Motzenbecker (MIT) for the Nostr signaling fallback, bundled with [noble-secp256k1](https://github.com/paulmillr/noble-secp256k1) by Paul Miller (MIT).

## License

[MIT](LICENSE) © 2026 Phước
