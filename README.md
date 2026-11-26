# TaskFlow — bản clone ClickUp (full-stack)

Ứng dụng quản lý công việc full-stack tái hiện trải nghiệm cốt lõi của **ClickUp 3.0**: hệ phân cấp
Workspace → Space → Folder → List → Task → Subtask, 6 kiểu view trên cùng dữ liệu, task detail đầy đủ,
cộng tác realtime, Docs, Dashboards, Goals, Inbox, Chat, Time tracking.

> Sản phẩm dùng tên **TaskFlow** và logo riêng (không dùng thương hiệu ClickUp), còn bố cục, luồng thao tác
> và tính năng bám sát ClickUp. Kế hoạch & phạm vi chi tiết: xem [PLAN.md](PLAN.md).

![List view](docs/screenshots/list-view.png)

## Chạy nhanh

Yêu cầu: **Node.js ≥ 20.12** (đã test với Node 22) và npm. Không cần cài database — dùng SQLite.

```bash
npm run setup     # cài dependencies + tạo DB SQLite + nạp dữ liệu demo
npm run dev       # chạy API (cổng 4000) + giao diện (cổng 5173)
```

Mở **http://localhost:5173** và bấm **“Explore the demo workspace”**, hoặc đăng nhập:

| Email | Mật khẩu | Vai trò |
|---|---|---|
| `demo@taskflow.dev` | `password123` | Owner (Minh Nguyen) |
| `linh@taskflow.dev`, `huy@taskflow.dev`, `sarah@…`, `david@…`, `mai@…` | `password123` | Thành viên khác |

Mẹo thử realtime: mở thêm một cửa sổ ẩn danh, đăng nhập `linh@taskflow.dev`, rồi thay đổi task/chat ở
cửa sổ kia — thay đổi hiện ngay, comment có `@mention` sẽ bắn thông báo.

### Các lệnh khác

| Lệnh | Tác dụng |
|---|---|
| `npm run db:reset` | Xoá toàn bộ dữ liệu và nạp lại dữ liệu demo (ngày tháng tính theo hôm nay) |
| `npm run build` | Build giao diện production vào `client/dist` |
| `npm start` | Chạy server production — phục vụ cả API lẫn giao diện tại **http://localhost:4000** |
| `npm run typecheck` | Kiểm tra TypeScript cho cả server và client |

Biến môi trường (tuỳ chọn, file `server/.env`, xem `server/.env.example`): `JWT_SECRET`, `PORT`.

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
├─ server/                      Node 22 · Express 5 · Prisma 6 (SQLite) · Socket.IO
│  ├─ prisma/schema.prisma      ~30 model: hierarchy, task & mọi quan hệ, docs, goals, chat…
│  ├─ prisma/seed.ts            dữ liệu demo (ngày tương đối với hôm nay)
│  └─ src/
│     ├─ index.ts               app, error handler, phục vụ client/dist ở production
│     ├─ lib/                   core (auth JWT, helpers), access (phân quyền theo workspace),
│     │                         realtime (rooms + invalidate), tasks (serialize, patch, activity, notify)
│     └─ routes/                auth, workspaces, hierarchy, tasks, collab (comments/notifs/search/chat),
│                               content (views/tags/fields/favorites/docs/dashboards/goals)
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
- **Optimistic UI**: thao tác trên task cập nhật cache ngay, rồi đồng bộ với phản hồi server.
- **Lọc/nhóm/sắp xếp ở client** trên dữ liệu của location → đổi view tức thì.
- **Thứ tự kéo-thả** dùng `order: Float` (chèn vào trung điểm giữa 2 phần tử).
- Rich text lưu dạng HTML; HTML hiển thị read-only được lọc script/event handler.

## Kiểm thử đã thực hiện

- `tsc --noEmit` sạch cho cả server và client; `vite build` thành công.
- Smoke test API bằng curl cho các endpoint chính.
- Test trình duyệt tự động (Chrome headless qua puppeteer-core): duyệt toàn bộ 25+ màn hình ở light/dark
  mode không có lỗi console; và kịch bản tương tác thật — tạo task inline, đổi status qua popover,
  comment có @mention → thông báo, subtask, autosave mô tả, **kéo-thả Board**, **kéo thanh Gantt**,
  bulk action, phím tắt `T`, doc + slash command autosave, chat realtime giữa 2 user, command palette,
  deep link `/t/AHN-1`, tạo Space theo template, filter, group, timer, mời thành viên, goal + target,
  thêm widget, tạo custom field, đổi workspace, đăng ký tài khoản mới.

## Giới hạn so với ClickUp thật

- Không có: Whiteboards, Mind maps, AI, Clips, Automations, Integrations, SSO/billing, app mobile.
- Docs lưu kiểu autosave + đồng bộ realtime theo lượt, chưa có soạn thảo đồng thời từng ký tự (CRDT).
- Cờ “private” của Space chỉ mang tính hiển thị; phân quyền đang ở cấp Workspace (owner/admin/member/guest).
- Mời thành viên với email mới sẽ tạo tài khoản với mật khẩu tạm `password123` (chưa gửi email).
- File đính kèm lưu cục bộ trong `server/uploads/`.

## Ảnh chụp

| | |
|---|---|
| ![Home](docs/screenshots/home.png) | ![Board](docs/screenshots/board-view.png) |
| ![Task detail](docs/screenshots/task-detail.png) | ![Gantt](docs/screenshots/gantt-view.png) |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Docs](docs/screenshots/docs.png) |
| ![Dark mode](docs/screenshots/dark-mode.png) | |
