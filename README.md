# Ghi luồng

Extension Chromium ghi video đang phát trong thẻ hiện tại và tải xuống MP4 nếu trình duyệt hỗ trợ, nếu không thì dùng WebM. Extension lấy nội dung từ phần tử video, nên thanh điều khiển và giao diện xung quanh trang không nằm trong bản ghi.

Nút **Tải video** tìm URL MP4, M4V, MOV hoặc WebM trong nguồn của player và các tài nguyên video mà trang đã tải, rồi tải tệp trực tiếp. Video phát bằng HLS/DASH, MediaSource hoặc MediaStream có thể không để lộ một tệp hoàn chỉnh; khi đó hãy dùng chức năng ghi.

## Cài đặt

1. Mở `chrome://extensions` trong Chromium.
2. Bật **Developer mode**.
3. Chọn **Load unpacked** và chọn thư mục này.
4. Mở trang có video, bấm biểu tượng extension rồi chọn **Bắt đầu ghi**. Chọn **Dừng ghi** khi xong.

Sau khi bắt đầu, icon hiện `REC`; thời lượng hiển thị trong popup và tooltip icon. Có thể đóng popup, chuyển tab hoặc chuyển sang ứng dụng khác; tiến trình ghi không phụ thuộc popup. Nếu video bị tạm dừng hoặc chờ dữ liệu, bản ghi cũng tạm dừng; khi live phát lại, bấm **Tiếp tục ghi** trong popup hoặc nút ▶ trên thanh điều khiển của video. Nếu Chrome chặn thu trực tiếp từ player vì nguồn video khác miền, extension chuyển sang ghi toàn bộ nội dung thẻ, bao gồm giao diện trang. Giữ thẻ nguồn mở. Khi lưu MP4, extension ghi thời lượng thực vào metadata của container để các trình phát ngoài trình duyệt nhận được độ dài và thanh tua. Tên tệp dùng tiêu đề tab lúc bắt đầu ghi kèm ngày giờ theo dạng `ngày-tháng-năm_giờ-phút-giây`. Extension chỉ xin quyền truy cập thẻ đang mở sau khi bạn bấm biểu tượng. Dữ liệu bản ghi được giữ trong bộ nhớ cho đến khi tạo tệp tải xuống.

Mỗi tab được ghi thành một phiên và tệp riêng; âm thanh không bị trộn giữa các tab. Nếu hai bản ghi có cùng tiêu đề và thời điểm, extension thêm số vào tên để tránh ghi đè.

Bật hoặc tắt hẹn giờ ngay dưới nút ghi; khi bật, chọn thời lượng 1–1440 phút để tự dừng và lưu. Mở biểu tượng bánh răng để nhập thư mục con tương đối trong Downloads. Để tệp mặc định vào `%USERPROFILE%\Videos\Screen Recordings` mà không dùng bộ chọn thư mục, đặt thư mục Downloads của Chrome thành vị trí đó và để trống ô thư mục con; Chromium không cho extension tự ghi vào đường dẫn tuyệt đối khác thư mục Downloads.

## Giới hạn

Trang cần phát video qua phần tử HTML video chuẩn và trình duyệt phải cho phép thu luồng đó. Nếu video nằm trong iframe khác miền, extension sẽ yêu cầu quyền truy cập đúng miền của player trước khi ghi; quyền này có thể thu hồi trong phần cài đặt extension. Nếu trang hoặc trình duyệt tự tạm dừng phát khi tab bị ẩn, extension không thể ép nguồn phát tiếp mà vẫn giữ cách thu video sạch. Extension không xử lý nội dung được bảo vệ bằng DRM, player không chuẩn hoặc video vẽ lên canvas. MP4/WebM được mã hóa lại nên chất lượng và bitrate có thể khác tệp nguồn; bản ghi dài dùng nhiều bộ nhớ cho đến khi tải xong.
