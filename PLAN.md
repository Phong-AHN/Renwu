# Kế hoạch: TaskFlow — bản clone nền tảng ClickUp

> Tên sản phẩm dùng trong app là **TaskFlow** (không dùng tên/logo ClickUp để tránh vấn đề thương hiệu),
> nhưng bố cục, luồng sử dụng và tính năng bám sát ClickUp 3.0.

## 1. Mục tiêu

Xây dựng một ứng dụng quản lý công việc full-stack chạy local, tái hiện trải nghiệm cốt lõi của ClickUp:
hệ phân cấp Workspace → Space → Folder → List → Task → Subtask, nhiều kiểu view trên cùng dữ liệu,
task detail đầy đủ, cộng tác thời gian thực, Docs, Dashboards, Goals, Inbox, Chat, Time tracking.

## 2. Stack kỹ thuật (đã quyết định)

| Lớp | Lựa chọn | Lý do |
|---|---|---|
| Frontend | React 19 + Vite 6 + TypeScript | Dev server nhanh, SPA phù hợp app dạng "workspace" |
| Styling | Tailwind CSS v4 + CSS variables | Light/Dark mode bằng biến semantic |
| Data fetching | TanStack Query | Cache, optimistic update, invalidate theo realtime event |
| State UI | Zustand | Auth, workspace hiện tại, modal, theme |
| Drag & drop | @dnd-kit | Board, List, Dashboard |
| Rich text | TipTap 2 | Description, Docs (slash command), Comments |
| Popover | @floating-ui/react | Dropdown/picker định vị chuẩn |
| Charts | Recharts | Dashboard widgets |
| Backend | Node 22 + Express 5 + TypeScript (tsx) | Đơn giản, nhanh |
| DB | SQLite + Prisma 6 | Không cần cài DB server, chạy ngay |
| Auth | JWT + bcrypt | Stateless |
| Realtime | Socket.IO | Đồng bộ task/comment/notification/chat giữa các tab/người dùng |
| Upload | multer → `server/uploads` | Attachments |

## 3. Kiến trúc

```
ClickUp_Clone/
├─ package.json          # npm workspaces + script dev/build/start
├─ server/               # API + realtime + Prisma
│  ├─ prisma/schema.prisma, seed.ts
│  └─ src/ (index.ts, routes/*, lib/*)
└─ client/               # SPA React
   └─ src/ (api, store, lib, components/{layout,ui,task,views,editor}, pages)
```

- REST API dưới `/api/*`, xác thực Bearer JWT.
- Socket.IO: room `ws:<workspaceId>` và `user:<userId>`; server phát event `task:*`, `hierarchy:changed`,
  `comment:*`, `notification:new`, `chat:message`, `doc:updated` → client invalidate cache tương ứng.
- Lọc/nhóm/sắp xếp task làm ở client (dữ liệu theo location), server chỉ lọc theo location.
- Thứ tự kéo-thả dùng `order: Float` (chèn = trung điểm 2 hàng xóm).
- Production: server phục vụ luôn `client/dist` → một cổng duy nhất.

## 4. Mô hình dữ liệu (tóm tắt)

User, Workspace, WorkspaceMember(role), Space, Folder, List, Status (theo Space, List có thể override),
Task (parent/subtasks, status, priority 1-4, start/due, estimate, points, order), TaskAssignee, TaskWatcher,
Tag/TaskTag, Checklist/ChecklistItem, Comment (thread, reactions, resolved), Activity, Attachment,
TimeEntry, TaskDependency (waiting_on / linked), CustomField/CustomFieldValue, View (type + config JSON),
Doc (trang lồng nhau), Dashboard/Widget, Goal/GoalTarget, Notification, Favorite, ChatChannel/ChatMessage.

## 5. Lộ trình & phạm vi tính năng

### Phase 1 — Nền tảng
- [ ] Khởi tạo monorepo, cấu hình build/dev
- [ ] Prisma schema + seed dữ liệu demo thực tế (ngày tương đối với hôm nay)
- [ ] Auth: đăng ký, đăng nhập, phiên JWT
- [ ] API hierarchy: Workspace/Space/Folder/List/Status CRUD
- [ ] API Task: CRUD, bulk, duplicate, move, assignees/tags/watchers, activity log, notifications

### Phase 2 — Trải nghiệm chính
- [ ] App shell: Topbar (search, New, timer, thông báo), Sidebar phân cấp có menu hành động, Favorites
- [ ] Location page (Everything/Space/Folder/List) + thanh View tabs, thêm/đổi tên/xoá view
- [ ] Toolbar: Search, Group by, Subtasks, Sort, Filter (AND/OR), Me mode, Show closed, Columns
- [ ] **List view**: nhóm theo status/assignee/priority/due/tag/list, inline edit, thêm task inline, subtasks lồng, kéo-thả, chọn nhiều + bulk actions
- [ ] **Board view**: Kanban kéo-thả giữa cột, thêm task trong cột, thu gọn cột
- [ ] **Calendar view**: tháng/tuần, kéo task sang ngày khác
- [ ] **Gantt view**: timeline ngày/tuần/tháng, kéo/resize thanh, đường "Today"
- [ ] **Table view**: dạng spreadsheet, sửa trực tiếp mọi cột
- [ ] **Workload view**: tải công việc theo thành viên/ngày
- [ ] **Task detail** (modal + trang đầy đủ): tên, status, assignees, dates, priority, estimate, time tracking, tags, custom fields, relationships, description rich text, subtasks, checklists, attachments, watchers, activity + comments (reply, reaction, resolve, @mention)
- [ ] Custom fields: text, number, dropdown, labels, date, checkbox, url, email, currency, rating, progress
- [ ] Quản lý status theo Space/List (màu, loại open/active/done/closed)

### Phase 3 — Module mở rộng
- [ ] Home: lời chào, My Work (Today/Overdue/Next/Unscheduled/Done), Priorities, Agenda, Recents
- [ ] Inbox: Primary/Later/Cleared, đánh dấu đã đọc, realtime
- [ ] Docs: hub + editor (slash command, page lồng nhau, autosave)
- [ ] Dashboards: widget số liệu, pie/bar/line, danh sách task, ghi chú; kéo-thả sắp xếp, đổi kích thước
- [ ] Goals: mục tiêu + targets (number/currency/boolean/task), tiến độ
- [ ] Chat: kênh, tin nhắn realtime
- [ ] Timesheets: bảng giờ theo tuần
- [ ] Command palette (Ctrl+K), phím tắt
- [ ] Settings: Profile, Workspace, Members (mời/đổi quyền/xoá), Tags, Custom fields; Dark mode

### Phase 4 — Hoàn thiện
- [ ] Kiểm thử trên trình duyệt thật, sửa lỗi
- [ ] README hướng dẫn chạy, tài khoản demo
- [ ] Git commit

### Ngoài phạm vi (không làm trong bản này)
Whiteboards, Mind maps, AI/Brain, Clips (quay màn hình), Integrations (Slack/GitHub…), Automations engine,
SSO/billing, mobile app, collaborative editing đồng thời từng ký tự (Docs dùng autosave + refresh realtime).

## 6. Quy ước
- UI tiếng Anh như ClickUp; tài liệu dự án tiếng Việt.
- Không lưu secret thật; JWT secret dev mặc định có thể override bằng biến môi trường `JWT_SECRET`.
- Mọi thay đổi task ghi Activity và phát realtime event.
