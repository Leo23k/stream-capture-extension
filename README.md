# Ghi luồng

Extension Chromium ghi video đang phát trong thẻ hiện tại và tải xuống MP4 nếu trình duyệt hỗ trợ, nếu không thì dùng WebM. Extension lấy nội dung từ phần tử video, nên thanh điều khiển và giao diện xung quanh trang không nằm trong bản ghi.

## Cài đặt

1. Mở `chrome://extensions` trong Chromium.
2. Bật **Developer mode**.
3. Chọn **Load unpacked** và chọn thư mục này.
4. Mở trang có video, bấm biểu tượng extension rồi chọn **Bắt đầu ghi**. Chọn **Dừng ghi** khi xong.

Sau khi bắt đầu, icon hiện `REC`; thời lượng hiển thị trong popup và tooltip icon. Có thể đóng popup, chuyển tab hoặc chuyển sang ứng dụng khác; tiến trình ghi không phụ thuộc popup. Giữ thẻ nguồn mở và để video tiếp tục phát. Extension tạo một Blob hoàn chỉnh khi dừng để tăng khả năng tua trong trình phát. Tên tệp dùng tiêu đề tab lúc bắt đầu ghi kèm ngày giờ theo dạng `ngày-tháng-năm_giờ-phút-giây`. Extension chỉ xin quyền truy cập thẻ đang mở sau khi bạn bấm biểu tượng. Dữ liệu bản ghi được giữ trong bộ nhớ cho đến khi tạo tệp tải xuống.

Mỗi tab được ghi thành một phiên và tệp riêng; âm thanh không bị trộn giữa các tab. Nếu hai bản ghi có cùng tiêu đề và thời điểm, extension thêm số vào tên để tránh ghi đè.

Bật hoặc tắt hẹn giờ ngay dưới nút ghi; khi bật, chọn thời lượng 1–1440 phút để tự dừng và lưu. Mở biểu tượng bánh răng để nhập thư mục con tương đối trong Downloads. Để tệp mặc định vào `%USERPROFILE%\Videos\Screen Recordings` mà không dùng bộ chọn thư mục, đặt thư mục Downloads của Chrome thành vị trí đó và để trống ô thư mục con; Chromium không cho extension tự ghi vào đường dẫn tuyệt đối khác thư mục Downloads.

## Giới hạn

Trang cần phát video qua phần tử HTML video chuẩn và trình duyệt phải cho phép thu luồng đó. Nếu trang hoặc trình duyệt tự tạm dừng phát khi tab bị ẩn, extension không thể ép nguồn phát tiếp mà vẫn giữ cách thu video sạch. Player trong iframe khác miền có thể không truy cập được. Extension không xử lý nội dung được bảo vệ bằng DRM, player không chuẩn hoặc video vẽ lên canvas. MP4/WebM được mã hóa lại nên chất lượng và bitrate có thể khác tệp nguồn; bản ghi dài dùng nhiều bộ nhớ cho đến khi tải xong.

