# TracePilot trên Render, Vercel và Oracle Cloud

Vercel chạy Next.js và các API cùng origin của trình duyệt. Render chạy Spring Boot, nhận webhook GitHub và xử lý hàng đợi. Oracle Ampere A1 chạy PostgreSQL/pgvector và RabbitMQ trên volume bền vững. Chỉ Render kết nối tới Oracle. GitHub gửi webhook thẳng tới Render.

```mermaid
flowchart LR
    Browser -->|HTTPS| Vercel[Next.js trên Vercel]
    Vercel -->|HTTPS| Render[Spring Boot trên Render]
    GitHub -->|HTTPS webhook| Render
    Render -->|PostgreSQL TLS| PostgreSQL[(PostgreSQL trên Oracle)]
    Render -->|AMQPS| RabbitMQ[RabbitMQ trên Oracle]
```

## 1. Chuẩn bị Oracle

1. Tạo một VM Ubuntu ARM64 Ampere A1 trong hạn mức Always Free, cài Docker Engine và Compose plugin. Dùng địa chỉ public ổn định và một tên DNS, ví dụ `data.example.com`. Tên này phải khớp SAN trên chứng chỉ TLS mà cả hai dịch vụ trình bày. Nếu dùng hai hostname, cấp chứng chỉ khớp cho từng dịch vụ.
2. Tạo chứng chỉ máy chủ cho từng dịch vụ từ cùng một CA. Giữ khóa CA ngoài VM và khóa máy chủ trên Oracle. Trong hai thư mục TLS khai báo ở `deploy/oracle/.env`, đặt `server.crt` và `server.key`. Dùng `docker run --rm --entrypoint id IMAGE postgres` hoặc `... rabbitmq` để xác nhận UID/GID thực tế. Khóa PostgreSQL phải thuộc user `postgres` trong container và có mode `0600`. Khóa RabbitMQ cũng chỉ cho user `rabbitmq` đọc, mode `0600`. Bảo đảm thư mục cha cho phép đúng user đi qua. Chỉ đưa chứng chỉ **CA công khai** lên Render.
3. Trong NSG hoặc security list hiệu lực của Oracle, chỉ cho TCP `5432` và `5671` từ **tất cả** dải outbound mà dashboard Render liệt kê cho service đã chọn. Tránh quy tắc khác cấp quyền rộng hơn. Giới hạn SSH theo IP quản trị. Compose chỉ mở hai cổng dữ liệu, còn management và AMQP không TLS giữ bên trong máy. Không dựa vào UFW để chặn cổng Docker nếu chưa kiểm tra đường forward thực tế.
4. Tại máy Oracle, vào `deploy/oracle`, sao chép `.env.example` thành `.env`, đặt file mode `0600`. Điền ba mật khẩu mạnh riêng biệt và đặt `ORACLE_LISTEN_ADDRESS` thành **IP riêng gắn trên NIC** nhận NAT từ IP public. Mặc định `127.0.0.1` chỉ dùng để thử local. Dùng volume Oracle riêng hoặc lưu dữ liệu Docker trên block volume theo quy trình của host.

```bash
docker compose config --quiet
docker compose up -d --wait
docker compose exec -T --user postgres postgres psql -U postgres -d tracepilot \
  -c "SELECT extversion FROM pg_extension WHERE extname = 'vector';"
```

Các script init chạy trên **volume PostgreSQL mới**. Chúng bật pgvector bằng tài khoản quản trị và cấp cho `tracepilot_app` quyền sở hữu database riêng để Flyway chạy. Tài khoản này không là superuser. Nếu nhập dữ liệu cũ, thử restore và kiểm tra checksum V4 trên bản sao trước. Dùng `pg_dump -Fc` định kỳ, giữ bản dump mã hóa ngoài VM và thử restore. Chứng chỉ hết hạn cần thay trên Oracle rồi reload hoặc restart theo dịch vụ; đổi CA cần cập nhật cả Render.

Tạo bản dump trên VM rồi chuyển vào nơi lưu trữ riêng tư ngoài VM. Dùng terminal Linux để giữ nguyên dữ liệu nhị phân từ `pg_dump`:

```bash
umask 077
docker compose exec -T --user postgres postgres pg_dump -U postgres -Fc tracepilot \
  > "tracepilot-$(date +%F).dump"
```

Lưu bản sao cấu hình RabbitMQ và chuẩn bị quy trình replay outbox khi cần phục hồi broker. Vì VM miễn phí có thể bị thu hồi, kiểm tra backup ngoài VM theo lịch và giữ bản dump gần nhất đã thử restore.

## 2. Tạo backend trên Render

- Kết nối GitHub `ITCrazy357/TracePilot`, import Blueprint `render.yaml` từ `main`. Tệp chỉ tạo web service Docker, dùng `backend/` làm root và `/actuator/health/readiness` làm health check. Lần tạo đầu cần điền env; lần sau Render có thể triển khai khi CI pass.
- Đặt `POSTGRES_HOST` và `RABBITMQ_HOST` theo DNS Oracle, `POSTGRES_PASSWORD` bằng `POSTGRES_APP_PASSWORD` và `RABBITMQ_PASSWORD` theo Oracle. Dùng `openssl rand -hex 32` tạo `AUTH_SIGNING_SECRET` đủ 64 ký tự. Đặt `oracle-ca.crt` trong **Secret Files**, tương ứng `/etc/secrets/oracle-ca.crt`. Không đưa khóa TLS của server hoặc mật khẩu quản trị database sang Render.
- Kiểm tra readiness trả HTTP 200 và `UP`. Nếu không, xem riêng lỗi DNS, NSG, chứng chỉ, quyền DB, Flyway và RabbitMQ. Giữ `verify-full` của PostgreSQL và xác minh hostname RabbitMQ khi xử lý lỗi.
- Sau khi tạo workspace thử, bật GitHub App theo [demo](demo.md). Đặt `GITHUB_PRIVATE_KEY_PATH=/etc/secrets/github-app.pem` và tải PEM qua Render Secret Files. Webhook URL là `https://<service>.onrender.com/webhooks/github`. Chỉ bật AI/RAG sau khi đã chủ động cấu hình provider và giới hạn chi phí.

## 3. Tạo frontend trên Vercel

- Import cùng repo, chọn **Root Directory `frontend`**, framework **Next.js**, Node.js **22.x**, Production Branch **`main`** và bật **Fluid Compute**. Các route server có timeout khai báo phù hợp với Fluid Compute; SSE có thể kết nối lại khi stream kết thúc.
- Đặt `BACKEND_URL=https://<service>.onrender.com` và `APP_ORIGIN=https://<frontend>.vercel.app` hoặc domain HTTPS chính thức, không có slash cuối. Chỉ cấp hai biến server này cho Vercel. Khi đổi domain, dùng một URL chính và cập nhật `APP_ORIGIN`; preview muốn cho phép ghi phải dùng origin và backend staging riêng.
- Web Locks phối hợp các tab hỗ trợ tính năng này trước khi xoay refresh token. Phần khóa trong một tiến trình Next vẫn bảo vệ các request cùng instance. Nếu request trực tiếp hoặc trình duyệt không có Web Locks gặp refresh đồng thời qua nhiều instance, người dùng có thể cần đăng nhập lại. Backend giữ chính sách token dùng một lần.

## 4. Xác nhận sau deploy

Đối chiếu commit trên cả hai dashboard. Kiểm tra đăng ký, đăng nhập, refresh ở hai tab, SSE sau reconnect và chạy một workflow fail trên GitHub thử đến khi có incident với log đã che. Kiểm tra audit và lỗi outbox. Render Free có cold start, giới hạn RAM và có thể ngủ khi thiếu HTTP traffic; worker trong cùng tiến trình cũng dừng lúc đó. GitHub chờ tối đa 10 giây và không tự gửi lại delivery đã fail. Thử một webhook sau khi service ngủ, kiểm tra delivery rồi dùng redelivery nếu cần. Render Free phù hợp cho demo; nếu cần nhận và xử lý sự kiện liên tục thì dùng Render có tiến trình chạy liên tục. Vercel Hobby dành cho dự án cá nhân phi thương mại.

Nguồn: [Render Blueprint](https://render.com/docs/blueprint-spec), [dải outbound Render](https://render.com/docs/outbound-ip-addresses), [Render Free](https://render.com/docs/free), [Vercel Functions](https://vercel.com/docs/functions/limitations), [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), [GitHub webhook failures](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries).
