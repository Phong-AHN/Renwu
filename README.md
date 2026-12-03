# Renwu — bản clone ClickUp (full-stack)

> **Bản chạy thật:** https://renwu-production.up.railway.app — bấm “Explore the demo workspace”.
> *Renwu* (任务) nghĩa là “nhiệm vụ”.

Ứng dụng quản lý công việc full-stack tái hiện trải nghiệm cốt lõi của **ClickUp 3.0**: hệ phân cấp
Workspace → Space → Folder → List → Task → Subtask, 6 kiểu view trên cùng dữ liệu, task detail đầy đủ,
cộng tác realtime, Docs, Dashboards, Goals, Inbox, Chat, Time tracking.

> Sản phẩm dùng tên **Renwu** và logo riêng (không dùng thương hiệu ClickUp), còn bố cục, luồng thao tác
> và tính năng bám sát ClickUp. Kế hoạch & phạm vi chi tiết: xem [PLAN.md](PLAN.md).

![List view](docs/screenshots/list-view.png)

## Chạy local

Yêu cầu: **Node.js ≥ 20.12** (đã test với Node 22), npm, và **PostgreSQL** (Redis tuỳ chọn).
Cách nhanh nhất là Docker:

```bash
npm run db:up                              # docker compose: Postgres 16 + Redis 7
cp server/.env.example server/.env         # lần đầu
npm run setup                              # cài dependencies + migrate + nạp dữ liệu demo
npm run dev                                # API (cổng 4000) + giao diện (cổng 5173)
npm run dev:full                           # như trên + worker (cần REDIS_URL)
```

Không có Redis thì app vẫn chạy đủ (realtime trong một tiến trình); worker chỉ chạy khi có `REDIS_URL`.

Mở **http://localhost:5173** và bấm **“Explore the demo workspace”**, hoặc đăng nhập:

| Email | Mật khẩu | Vai trò |
|---|---|---|
| `demo@renwu.dev` | `password123` | Owner (Minh Nguyen) |
| `linh@renwu.dev`, `huy@renwu.dev`, `sarah@…`, `david@…`, `mai@…` | `password123` | Thành viên khác |

Mẹo thử realtime: mở thêm một cửa sổ ẩn danh, đăng nhập `linh@renwu.dev`, rồi thay đổi task/chat ở
cửa sổ kia — thay đổi hiện ngay, comment có `@mention` sẽ bắn thông báo.

### Các lệnh khác

| Lệnh | Tác dụng |
|---|---|
| `npm run db:migrate` | Áp dụng migration Prisma (`prisma migrate deploy`) |
| `npm run db:reset` | **Xoá toàn bộ dữ liệu** và nạp lại dữ liệu demo (ngày tính theo `SEED_TZ`, mặc định giờ Việt Nam) |
| `npm run worker` | Chạy worker (BullMQ) |
| `npm run build` | Build giao diện production vào `client/dist` |
| `npm start` | Chạy server production — phục vụ cả API lẫn giao diện tại **http://localhost:4000** |
| `npm run typecheck` | Kiểm tra TypeScript cho cả server và client |

Biến môi trường (file `server/.env`, xem `server/.env.example`): `DATABASE_URL` (bắt buộc), `REDIS_URL`,
`JWT_SECRET`, `PORT`, `UPLOAD_DIR`, `SEED_DEMO` (`false` để không nạp demo), `SEED_TZ`.

## Triển khai trên Railway

Project Railway **renwu** (môi trường `production`) gồm 4 service:

| Service | Vai trò | Ghi chú |
|---|---|---|
| **renwu** | Web: API + Socket.IO + giao diện build sẵn | Domain https://renwu-production.up.railway.app · volume `/data` lưu file đính kèm · healthcheck `/api/health` |
| **renwu-worker** | Worker BullMQ (`SERVICE_ROLE=worker`) | Nhắc hạn (5 phút/lần), reminder cá nhân (mỗi phút), task lặp lại "theo lịch" và automation "khi đến hạn" (15/5 phút), tự dừng timer > 12h, dọn thông báo cũ (03:00) |
| **Postgres** | Database | Chỉ mạng nội bộ (không mở cổng public) |
| **Redis** | Hàng đợi job + Socket.IO adapter | Worker đẩy thông báo realtime qua Redis tới trình duyệt |

Cách hoạt động:
- Cả web và worker build từ cùng một `Dockerfile`; `scripts/start.sh` chọn tiến trình theo `SERVICE_ROLE`.
- Mỗi lần web khởi động: `prisma migrate deploy` → seed demo **chỉ khi DB trống** → chạy server.
- Biến môi trường dùng reference của Railway: `DATABASE_URL=${{Postgres.DATABASE_URL}}`,
  `REDIS_URL=${{Redis.REDIS_URL}}`; `JWT_SECRET` là chuỗi ngẫu nhiên sinh lúc cài đặt.

Biến môi trường tuỳ chọn (đặt trên service **renwu** và **renwu-worker**):

| Biến | Tác dụng |
|---|---|
| `SMTP_URL` | Bật gửi email thông báo, ví dụ `smtps://user:pass@smtp.example.com:465` |
| `MAIL_FROM` | Người gửi, mặc định `Renwu <no-reply@renwu.app>` |
| `APP_URL` | Địa chỉ app dùng trong link email / lịch iCal; mặc định lấy từ `RAILWAY_PUBLIC_DOMAIN` |
| `GOOGLE_CLIENT_ID` | Bật nút **Continue with Google** (OAuth client ID loại *Web application* tạo trong Google Cloud Console; thêm địa chỉ app vào *Authorized JavaScript origins*) |
| `APP_TZ` | Múi giờ cho sự kiện cả ngày trong lịch iCal (mặc định `SEED_TZ`, rồi `UTC`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Tuỳ chọn: khoá Web Push cố định; nếu không đặt, server tự tạo một lần và lưu (mã hoá) trong DB |

Thùng rác (Trash) tự xoá vĩnh viễn mục quá 30 ngày (chạy trong service web vì file nằm trên volume của web).

Deploy lại sau khi sửa code (từ thư mục gốc, đã `railway link`):

```bash
railway up --service renwu --detach -m "mô tả thay đổi"
railway up --service renwu-worker --detach -m "mô tả thay đổi"
railway logs --service renwu          # xem log
```

Muốn xoá sạch và nạp lại dữ liệu demo trên production (**mất toàn bộ dữ liệu**): mở shell vào service
`railway ssh --service renwu` (cần SSH key đã đăng ký với Railway) rồi chạy
`cd /app/server && node --import tsx prisma/seed.ts --reset`.

## Chuyển dữ liệu từ ClickUp

Renwu có sẵn trình import cho **toàn bộ một ClickUp Workspace** (Settings → **Import**):

1. Trong ClickUp: bấm avatar → **Settings** → **Apps** → mục **API Token** → **Generate** (hoặc copy token
   đang có, bắt đầu bằng `pk_`).
2. Trong Renwu: **Settings → Import** → dán token → **Connect** → chọn Workspace và các mục muốn chép →
   **Start import**. Có thể đóng trang; tiến độ chạy nền và cập nhật realtime.
3. Xong thì bấm **Open workspace**. Vào **Settings → People** → **Temporary password** để cấp mật khẩu tạm
   (hiện một lần) cho đồng nghiệp cần đăng nhập; lần đăng nhập đầu tiên sẽ "nhận" tài khoản.
4. Có thể vào ClickUp tạo lại token để vô hiệu token cũ.

**Sync lại (không tạo trùng):** chạy lại Import với cùng ClickUp Workspace và chọn **“Sync into …”** thay vì
tạo workspace mới. Sync khớp mọi thứ theo ID của ClickUp (Space, List, field, task, comment, file, time,
Docs, Goals, chat), chỉ **thêm phần còn thiếu** và **điền ngày/field đang trống**; bật “overwrite” nếu muốn
lấy giá trị ClickUp đè lên task đã có. Sau mỗi lần import/sync có bảng **Verification** so sánh số task,
task đã đóng, subtask và hạn chót giữa ClickUp và Renwu theo từng List.

**Được chép:** thành viên (và vai trò), Space/Folder/List, bộ status (kể cả override ở Folder/List), custom
field, tag, task & subtask lồng nhau (cả task đã đóng/đã archive), mô tả, độ ưu tiên, ngày, ước lượng, sprint
points, checklist, phụ thuộc/liên kết, comment + reply + @mention + reaction, file đính kèm (file trên ClickUp
được tải về; link ngoài giữ nguyên dạng link), time tracking, Docs (cả trang con), Goals + target, kênh chat
public cùng tin nhắn.

**Thành viên:** chỉ những người đang có trong ClickUp Workspace mới thành thành viên. Người đã rời ClickUp vẫn có
tài khoản (để task, comment, lịch sử hiện đúng tên) nhưng không vào workspace. Khi **Sync**, Renwu liệt kê các thành
viên không còn trên ClickUp (đánh dấu sẵn) để gỡ khỏi workspace; task, comment và lịch sử của họ được giữ nguyên.

Field **Location** của ClickUp được chép kèm toạ độ để hiện trên Map view (workspace import trước đây sẽ được
nâng cấp field tại chỗ khi chạy Sync).

**Không chép / giới hạn:** Dashboards, Views, Automations, Whiteboards; kênh chat private và tin nhắn riêng
(để không lộ cho cả workspace); custom field loại formula/relationship/file; ảnh chèn trong mô tả (vẫn có
trong phần đính kèm); subfolder được làm phẳng thành "Cha / Con"; mã task kiểu `SHE-12` của ClickUp được ghi
trong activity "imported". Space private của ClickUp vẫn private và được chia sẻ cho các thành viên ClickUp
liệt kê trên Space đó.

**Thời gian:** ClickUp cho ~100 request/phút với gói Free–Business (khoảng 2–3 request mỗi task), nên
workspace vài nghìn task có thể mất cả giờ. **Đừng redeploy service web khi đang import** — job sẽ dừng và
cần chạy lại.

## Tính năng

**Hệ phân cấp & điều hướng**
- Workspace (nhiều workspace, chuyển đổi nhanh), Space (màu, private, template workflow), Folder, List.
- Sidebar dạng cây có menu hành động (đổi tên, màu, statuses, di chuyển List, copy link, archive, xoá),
  Favorites, kéo giãn độ rộng, thu gọn về icon rail.
- Status tuỳ chỉnh theo Space, List có thể override (Not started / Active / Done / Closed); xoá status
  sẽ tự chuyển task sang status phù hợp nhất.

**6 kiểu view** (mỗi location có nhiều view, đặt tên, nhân bản, xoá; cấu hình view được lưu)
- **List**: nhóm theo Status/Assignee/Priority/Due date/Tags/List, sửa trực tiếp mọi cột, subtasks
  thu gọn/mở rộng/tách riêng, thêm task inline, kéo-thả sắp xếp & đổi nhóm, chọn nhiều + bulk actions.
- **Board**: Kanban kéo-thả giữa cột (đổi status/priority/assignee theo cách nhóm), thu gọn cột.
- **Calendar**: tháng/tuần, kéo task sang ngày khác, panel task chưa lên lịch, double-click để tạo task.
- **Gantt**: zoom ngày/tuần/tháng, kéo thanh để dời lịch, kéo mép để đổi ngày bắt đầu/kết thúc,
  mũi tên phụ thuộc (đỏ khi trễ), đường Today.
- **Table**: dạng spreadsheet, sắp xếp theo cột, sửa trực tiếp.
- **Workload**: tải công việc theo thành viên × ngày với ngưỡng capacity.
- Toolbar chung: Search, Group, Subtasks, Sort, Filter (AND/OR, nhiều điều kiện, cả custom field),
  Me mode, lọc nhanh theo avatar, Show closed, Show archived, chọn cột.

**Task detail** (modal lớn hoặc trang riêng `/t/<id>`, hỗ trợ ID dạng `AHN-12`)
- Status + nút hoàn thành, assignees, start/due date, priority, time estimate, **time tracking**
  (timer chạy realtime trên topbar, nhập tay, lịch sử), tags, sprint points, relationships
  (waiting on / blocking / linked), watchers, custom fields.
- Mô tả rich text (TipTap: heading, list, checklist, code, quote, link, highlight, **slash command `/`**).
- Subtasks, checklists (giao người, đánh dấu), attachments (kéo-thả file vào task).
- Activity log đầy đủ + comment (reply, reaction emoji, resolve, sửa/xoá, **@mention**), hiển thị
  ai đang cùng xem task (presence).

**Custom fields**: Dropdown, Labels, Text, Number, Money, Date, Checkbox, Rating, Progress, Website,
Email — phạm vi List / Space / toàn Workspace.

**Các module khác**
- **Home**: My Work (Today / Overdue / Next / Unscheduled / Done / Delegated), Agenda, Priorities,
  Recents, biểu đồ giờ làm trong tuần.
- **Inbox**: Primary / Later / Cleared, chưa đọc, đánh dấu tất cả, thông báo realtime kèm toast.
- **Docs**: thư viện doc, editor với trang con lồng nhau, icon, autosave, gắn vào Space.
- **Dashboards**: widget số liệu, pie trạng thái, bar theo người/priority/List, line hoàn thành 14 ngày,
  danh sách task, giờ đã track, ghi chú; đổi nguồn dữ liệu, kích thước, kéo-thả sắp xếp.
- **Goals**: thư mục mục tiêu, targets kiểu số / tiền tệ / đúng-sai / tiến độ task của một List.
- **Chat**: kênh, tin nhắn realtime, typing indicator, reaction, sửa/xoá, @mention, tạo task từ tin nhắn.
- **Timesheets**: bảng giờ theo tuần, của tôi hoặc cả team, nhập giờ trực tiếp.
- **Command palette** (`Ctrl+K`): tìm task/list/doc/người, điều hướng, hành động nhanh.
- **Settings**: hồ sơ, đổi mật khẩu, giao diện **Light/Dark/Auto**, workspace (tên, màu, tiền tố ID),
  thành viên (mời, đổi quyền, xoá), tags, custom fields.

**Bổ sung (bản 2026-11-30)**
- **Phân quyền:** Space private + chia sẻ (Space menu → Share & permissions); guest chỉ thấy Space được chia
  sẻ, không vào Goals/Dashboards/Chat; chỉ admin đổi quyền xem của Space.
- **Task:** subtask nhiều cấp, giờ cụ thể cho ngày bắt đầu/hạn chót, task lặp lại (khi xong hoặc theo
  lịch), loại task tuỳ chỉnh + Milestone (kim cương trên Gantt), gộp task, đổi task ↔ subtask, estimate theo
  từng người, link chia sẻ public chỉ-đọc.
- **Trash** (30 ngày, khôi phục nguyên trạng) và **Templates** cho task/List/Folder/Space/Doc.
- **Automations:** "Khi … (và nếu …) thì …" cho Workspace/Space/Folder/List, có lịch sử chạy.
- **View mới:** Timeline, Team, Activity, Mind map, Form (biểu mẫu public tạo task), Embed; group theo custom
  field; sort 2 cấp; xuất CSV mọi view; import CSV vào List.
- **Sprints:** Sprint folder, Complete sprint (chuyển việc dở sang sprint sau), thanh tiến độ, widget
  burndown/velocity; thêm widget cumulative flow, calculation, goals, embed.
- **Docs:** chèn ảnh/bảng/YouTube/màu chữ, lịch sử phiên bản + khôi phục, comment theo thread, link public.
- **Chat:** thread, tin nhắn riêng (DM), kênh private, gửi file, số tin chưa đọc.
- **Cá nhân:** Reminders, Notepad, cài đặt thông báo (+ email nếu có `SMTP_URL`), ảnh đại diện, **2FA**
  (TOTP + mã khôi phục).
- **Tích hợp:** API token cá nhân (`Authorization: Bearer rw_…`), webhooks ký HMAC-SHA256.
- **Custom field mới:** People, Phone, Location, Formula, Relationship, Voting.
- **Mobile:** sidebar dạng ngăn kéo, task toàn màn hình, chat/settings gọn cho điện thoại.

**Bổ sung (bản 2026-12-01)**
- **Docs gõ cùng lúc (realtime):** nhiều người sửa một Doc đồng thời, thấy con trỏ + tên của nhau, avatar
  người đang mở; không ghi đè lẫn nhau (CRDT Yjs). Khôi phục phiên bản sẽ nạp lại cho mọi người đang mở.
- **Whiteboards** (sidebar → Whiteboards): sticky note, hình chữ nhật/elip/thoi, chữ, mũi tên nối giữa các
  hình (tự bám khi kéo), bút vẽ tự do; zoom/pan, undo/redo thay đổi của mình, con trỏ người khác, đổi màu,
  nhân bản, đưa lên trên; **biến sticky thành task** (chip trạng thái task hiện ngay trên note).
  Phím tắt: V chọn · H kéo · S sticky · R/O/D hình · T chữ · A mũi tên · P bút · Ctrl+Z/Ctrl+Shift+Z ·
  Ctrl+D nhân bản · Del xoá · Space + kéo để pan · Ctrl + cuộn để zoom.
- **Map view:** thêm view "Map" cho Space/Folder/List; pin theo field Location, màu theo status, bấm pin để
  xem/mở task, danh sách bên phải, "Locate" để tự lấy toạ độ cho các task chỉ có địa chỉ chữ. Field Location
  có ô tìm địa chỉ (OpenStreetMap Nominatim qua server, cache + tối đa 1 request/giây). Bản đồ dùng tile
  OpenStreetMap; có thể đổi nguồn tile bằng biến build `VITE_MAP_TILES`, đổi geocoder bằng `GEOCODER_URL`.

**Bổ sung (bản 2026-12-03)**
- **Đăng nhập:** "Forgot password?" gửi link đặt lại (1 giờ, dùng 1 lần; cần `SMTP_URL`), **Continue with Google**
  (cần `GOOGLE_CLIENT_ID`), Settings → Security → **Sign out of other devices**; đặt lại/đổi mật khẩu cũng đăng
  xuất các thiết bị khác.
- **Giao comment (Assigned comments):** nút *Assign* khi viết comment hoặc menu "Assign to…" trên comment; người
  được giao nhận thông báo, thấy ở Home → *Assigned comments*, bấm **Resolve** khi xong (người viết được báo).
- **View:** view riêng tư (ổ khoá, chỉ mình thấy), **Set as default view** cho mọi người, **Public link…** cho
  view của Space/Folder/List (trang chỉ đọc `/p/view/…`, giữ bộ lọc/nhóm của view; không lộ mô tả, comment, email).
- **Calendar sync:** Settings → Calendar sync tạo link `.ics` riêng (task của tôi hoặc mọi thứ tôi thấy) để thêm vào
  Google Calendar / Outlook / Apple Calendar; có thể tạo lại hoặc tắt link.
- **Thông báo đẩy trên trình duyệt:** Settings → Notifications → *Browser notifications on this device*; mọi
  thông báo Inbox được đẩy (mã hoá đầu-cuối) kể cả khi đã đóng tab, bấm vào mở đúng task.
- **Time in Status:** mục *Time in status* trong task; widget Dashboard **Time in status**, **Cycle time**
  (từ lần đầu "in progress" tới done), **Lead time** (từ lúc tạo tới done), **Burnup**.
- **Teams (nhóm người dùng):** Settings → People → Teams; gõ `@nhóm` để nhắc cả nhóm, chọn nhóm trong ô
  Assignees để giao cho tất cả thành viên.

### Phím tắt

| Phím | Hành động |
|---|---|
| `Ctrl + K` hoặc `/` | Mở command palette / tìm kiếm |
| `T` | Tạo task mới |
| `[` | Ẩn/hiện sidebar |
| `Esc` | Đóng task / modal |
| `Ctrl + Enter` | Gửi comment / tin nhắn |
| `/` trong editor | Chèn block (heading, checklist, code…) |
| `@` trong editor | Nhắc tên thành viên |

## Kiến trúc

```
ClickUp_Clone/
├─ Dockerfile, scripts/start.sh  Image chung cho web + worker trên Railway
├─ docker-compose.yml           Postgres + Redis cho dev local
├─ server/                      Node 22 · Express 5 · Prisma 6 (PostgreSQL) · Socket.IO · Redis · BullMQ
│  ├─ prisma/schema.prisma      ~30 model: hierarchy, task & mọi quan hệ, docs, goals, chat…
│  ├─ prisma/seed.ts            dữ liệu demo (ngày tương đối với hôm nay)
│  └─ src/
│     ├─ index.ts               app, error handler, phục vụ client/dist ở production
│     ├─ worker.ts, jobs.ts     worker BullMQ và các job nền
│     ├─ lib/                   core (auth JWT, helpers), access (phân quyền theo workspace),
│     │                         realtime (rooms + invalidate), tasks (serialize, patch, activity, notify)
│     │                         collab (phòng Yjs cho Docs/Whiteboards: đồng bộ, awareness, lưu DB)
│     └─ routes/                auth, workspaces, hierarchy, tasks, collab (comments/notifs/search/chat),
│                               content (views/tags/fields/favorites/docs/dashboards/goals), whiteboards,
│                               geo (proxy tìm địa chỉ)
└─ client/                      React 19 · Vite 6 · Tailwind v4 · TanStack Query · Zustand · TipTap · dnd-kit · Recharts
   └─ src/
      ├─ lib/                   api + socket, hooks dữ liệu & taskActions (optimistic), taskView (lọc/nhóm/sắp xếp)
      ├─ store/                 auth, ui (workspace, theme, modal, recents…)
      ├─ components/            layout (Topbar, Sidebar, CommandPalette…), task, views, editor, ui
      └─ pages/                 Home, Inbox, LocationPage, Docs, Dashboards, Goals, Chat, Timesheets, Settings…
```

Quyết định chính:
- **Realtime theo kiểu invalidate**: mỗi thay đổi, server phát danh sách query key tới room
  `ws:<workspaceId>` (trừ socket đã gây ra thay đổi); client chỉ việc refetch. Đơn giản, ít lỗi đồng bộ.
  Với Redis, Socket.IO adapter đồng bộ nhiều instance web, và worker phát sự kiện qua Redis emitter.
- **Optimistic UI**: thao tác trên task cập nhật cache ngay, rồi đồng bộ với phản hồi server.
- **Lọc/nhóm/sắp xếp ở client** trên dữ liệu của location → đổi view tức thì.
- **Thứ tự kéo-thả** dùng `order: Float` (chèn vào trung điểm giữa 2 phần tử).
- Rich text lưu dạng HTML; HTML hiển thị read-only được lọc script/event handler.
- **Soạn thảo đồng thời** dùng Yjs qua chính kết nối Socket.IO: server giữ một Y.Doc cho mỗi Doc/Whiteboard
  đang mở, gộp cập nhật, phát cho người khác và lưu (debounce 1,5 s) vào cột `ydoc`. Doc vẫn lưu bản HTML để
  tìm kiếm, link public và lịch sử phiên bản; ghi nội dung từ ngoài editor sẽ xoá trạng thái chung để mọi
  người nạp lại.

## Kiểm thử đã thực hiện

- `tsc --noEmit` sạch cho cả server và client; `vite build` thành công.
- 9 bộ test API end-to-end (259 kịch bản) chạy trên Postgres thật + server ClickUp giả lập: import (51),
  sync (30), phân quyền (26), trash/template/lặp lại/merge/loại task (33), automations (18),
  docs/chat/link public (28), form/view/activity (18), sprint/CSV/estimate (16), tài khoản/2FA/API/webhook (39);
  kèm test giao diện bằng Chrome headless cho từng đợt (gồm khổ điện thoại 390px).
- Test 2 trình duyệt cùng lúc: Doc realtime (11 kịch bản: gõ đồng thời hội tụ, con trỏ, lưu, khôi phục phiên
  bản), Whiteboard (19: đồng bộ hình/mũi tên/bút, kéo, con trỏ, undo, tạo task, preview, xoá), Map view
  (21: geocoder giả lập, cache, giãn 1 giây, pin, Locate, tìm địa chỉ, chống chèn HTML).
- Smoke test API bằng curl cho các endpoint chính.
- Test trình duyệt tự động (Chrome headless qua puppeteer-core): duyệt toàn bộ 25+ màn hình ở light/dark
  mode không có lỗi console; và kịch bản tương tác thật — tạo task inline, đổi status qua popover,
  comment có @mention → thông báo, subtask, autosave mô tả, **kéo-thả Board**, **kéo thanh Gantt**,
  bulk action, phím tắt `T`, doc + slash command autosave, chat realtime giữa 2 user, command palette,
  deep link `/t/AHN-1`, tạo Space theo template, filter, group, timer, mời thành viên, goal + target,
  thêm widget, tạo custom field, đổi workspace, đăng ký tài khoản mới.

## Giới hạn so với ClickUp thật

- Không có: AI, Clips, tích hợp sẵn với Slack/GitHub (dùng webhooks + API thay thế), SSO/billing,
  app mobile gốc (web đã dùng được trên điện thoại).
- Soạn thảo đồng thời (Docs, Whiteboards) giữ trạng thái chung trong tiến trình web, nên cần **một** instance
  web (Railway hiện chạy 1 replica). Muốn chạy nhiều replica phải thêm lớp đồng bộ Yjs qua Redis.
- Whiteboard chưa có: frame/section, chèn ảnh, xuất PNG, nhúng task/doc có sẵn lên bảng.
- Tile OpenStreetMap công cộng chỉ hợp với lượng dùng vừa phải; dùng nhiều nên đổi `VITE_MAP_TILES` sang nhà
  cung cấp tile riêng.
- Chia sẻ theo cấp Space (chưa phân quyền riêng từng List/task); vai trò tuỳ chỉnh chưa có.
- Email chỉ gửi khi cấu hình `SMTP_URL`; mời thành viên mới vẫn dùng mật khẩu tạm do admin trao tay.
- File đính kèm lưu trên đĩa (`server/uploads/` khi dev, volume `/data` trên Railway) — chưa dùng object storage.

## Ảnh chụp

| | |
|---|---|
| ![Home](docs/screenshots/home.png) | ![Board](docs/screenshots/board-view.png) |
| ![Task detail](docs/screenshots/task-detail.png) | ![Gantt](docs/screenshots/gantt-view.png) |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Docs](docs/screenshots/docs.png) |
| ![Dark mode](docs/screenshots/dark-mode.png) | |
