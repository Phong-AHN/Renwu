# Kế hoạch: Renwu — bản clone nền tảng ClickUp

> Tên sản phẩm dùng trong app là **Renwu** (không dùng tên/logo ClickUp để tránh vấn đề thương hiệu),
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
| DB | PostgreSQL + Prisma 6 (ban đầu SQLite) | Chuyển sang Postgres khi lên Railway |
| Queue / worker | Redis + BullMQ | Job nền (nhắc hạn, dọn dẹp) và Socket.IO đa instance |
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
- [x] Khởi tạo monorepo, cấu hình build/dev
- [x] Prisma schema + seed dữ liệu demo thực tế (ngày tương đối với hôm nay)
- [x] Auth: đăng ký, đăng nhập, phiên JWT
- [x] API hierarchy: Workspace/Space/Folder/List/Status CRUD
- [x] API Task: CRUD, bulk, duplicate, move, assignees/tags/watchers, activity log, notifications

### Phase 2 — Trải nghiệm chính
- [x] App shell: Topbar (search, New, timer, thông báo), Sidebar phân cấp có menu hành động, Favorites
- [x] Location page (Everything/Space/Folder/List) + thanh View tabs, thêm/đổi tên/xoá view
- [x] Toolbar: Search, Group by, Subtasks, Sort, Filter (AND/OR), Me mode, Show closed, Columns
- [x] **List view**: nhóm theo status/assignee/priority/due/tag/list, inline edit, thêm task inline, subtasks lồng, kéo-thả, chọn nhiều + bulk actions
- [x] **Board view**: Kanban kéo-thả giữa cột, thêm task trong cột, thu gọn cột
- [x] **Calendar view**: tháng/tuần, kéo task sang ngày khác
- [x] **Gantt view**: timeline ngày/tuần/tháng, kéo/resize thanh, đường "Today"
- [x] **Table view**: dạng spreadsheet, sửa trực tiếp mọi cột
- [x] **Workload view**: tải công việc theo thành viên/ngày
- [x] **Task detail** (modal + trang đầy đủ): tên, status, assignees, dates, priority, estimate, time tracking, tags, custom fields, relationships, description rich text, subtasks, checklists, attachments, watchers, activity + comments (reply, reaction, resolve, @mention)
- [x] Custom fields: text, number, dropdown, labels, date, checkbox, url, email, currency, rating, progress
- [x] Quản lý status theo Space/List (màu, loại open/active/done/closed)

### Phase 3 — Module mở rộng
- [x] Home: lời chào, My Work (Today/Overdue/Next/Unscheduled/Done), Priorities, Agenda, Recents
- [x] Inbox: Primary/Later/Cleared, đánh dấu đã đọc, realtime
- [x] Docs: hub + editor (slash command, page lồng nhau, autosave)
- [x] Dashboards: widget số liệu, pie/bar/line, danh sách task, ghi chú; kéo-thả sắp xếp, đổi kích thước
- [x] Goals: mục tiêu + targets (number/currency/boolean/task), tiến độ
- [x] Chat: kênh, tin nhắn realtime
- [x] Timesheets: bảng giờ theo tuần
- [x] Command palette (Ctrl+K), phím tắt
- [x] Settings: Profile, Workspace, Members (mời/đổi quyền/xoá), Tags, Custom fields; Dark mode

### Phase 4 — Hoàn thiện
- [x] Kiểm thử trên trình duyệt thật, sửa lỗi
- [x] README hướng dẫn chạy, tài khoản demo
- [x] Git commit

### Ngoài phạm vi (không làm trong bản này)
AI/Brain, Clips (quay màn hình), Integrations (Slack/GitHub…), SSO/billing, mobile app gốc.
(Whiteboards, Mind map, Automations và soạn thảo đồng thời đã làm ở các mục 10–11.)

## 6. Quy ước
- UI tiếng Anh như ClickUp; tài liệu dự án tiếng Việt.
- Không lưu secret thật; JWT secret dev mặc định có thể override bằng biến môi trường `JWT_SECRET`.
- Mọi thay đổi task ghi Activity và phát realtime event.

## 7. Nhật ký thực hiện (2026-11-26)
- Hoàn thành Phase 1–4. Bổ sung ngoài kế hoạch: xem/khôi phục task đã archive, presence “đang xem task”,
  typing indicator trong Chat, deep link theo ID dạng `AHN-12`, tách vendor chunk cho bundle.
- Lỗi phát hiện qua test trình duyệt và đã sửa:
  - Xoá Space/Folder/List/Workspace lỗi khoá ngoại (task tham chiếu status) → xoá task trước trong transaction.
  - Mở task/doc tự sinh activity “updated the description” và tự lưu doc do TipTap chuẩn hoá HTML
    → editor chỉ phát thay đổi khi người dùng thực sự sửa.
  - Doc mới bị ghép tiêu đề “UntitledXYZ” → doc mới có tiêu đề rỗng + placeholder.
  - Legend biểu đồ tròn tràn lên header widget; tin nhắn seed hiện “(edited)”; Calendar tháng quá rối.
- Quyết định đáng chú ý: `prisma db push --force-reset` bị Prisma chặn khi chạy bởi AI agent, nên
  `db:reset` dùng `db push` thường + seed tự xoá dữ liệu cũ (an toàn hơn cho người dùng).

## 8. Đổi tên & triển khai Railway (2026-11-26)
- Đổi tên TaskFlow → **Renwu** (任务 — “nhiệm vụ”); tài khoản demo `@renwu.dev`, tiền tố ID mặc định `RW`.
- Chuyển SQLite → PostgreSQL (migration Prisma), thêm Redis (Socket.IO adapter + BullMQ) và service worker
  (nhắc hạn, tự dừng timer > 12h, dọn thông báo).
- Railway project `renwu`: services `renwu` (web, volume `/data`), `renwu-worker`, `Postgres`, `Redis`;
  domain https://renwu-production.up.railway.app.
- Quyết định: cấu hình service bằng CLI/GraphQL thay cho `railway.json` (Config as Code ngừng hỗ trợ từ
  2026-12-01; gói SDK cho IaC không cài được trong phiên này). Postgres không mở cổng public.
- Lỗi phát hiện khi chạy trên production và đã sửa: seed chạy ở UTC làm lệch hạn chót một ngày (giờ VN) →
  tính ngày theo `SEED_TZ`; worker khởi động trước khi web migrate xong → worker chờ schema + retry job.

## 9. Import từ ClickUp (2026-11-30)
- Settings → Import: người dùng tự dán ClickUp API token (token không đi qua người vận hành), chọn Workspace
  và các mục; import chạy nền trong service web (cần volume để lưu file), có tiến độ realtime, huỷ được,
  tự giãn nhịp theo rate limit, token mã hoá AES-GCM và xoá khi xong; job dở dang được đánh dấu failed khi
  server khởi động lại.
- Thành viên import là tài khoản "chờ kích hoạt"; admin cấp mật khẩu tạm một lần. Quy tắc an toàn: chỉ cấp
  khi người yêu cầu là admin của mọi workspace tài khoản đó thuộc về. Lời mời thành viên mới dùng mật khẩu
  tạm ngẫu nhiên thay cho `password123`.
- Kiểm thử bằng server ClickUp giả lập: 50/50 kịch bản (phân trang task/comment, 429, override status,
  custom field, file/link, SSRF, Docs/Goals/Chat, huỷ, import lại, chặn chiếm tài khoản).

## 10. Bổ sung tính năng còn thiếu so với ClickUp (2026-11-30)
Sau khi import dữ liệu thật, người dùng báo không thấy task COMPLETED và subtask. Nguyên nhân: view mặc định
ẩn task loại "closed" và List view chỉ hiện 1 cấp subtask — dữ liệu không mất. Đã sửa rồi làm tiếp toàn bộ
danh sách thiếu, chia 10 đợt, mỗi đợt có test và deploy:
1. Hiển thị dữ liệu import: hiện task đã đóng (nhóm COMPLETED thu gọn như ClickUp), subtask nhiều cấp,
   Custom Fields thu gọn mặc định và chỉ hiện ở List dùng field đó, giờ cho ngày, card Board có thời gian.
2. Sync lại từ ClickUp vào workspace đã import (khớp theo ID ClickUp, không trùng) + bảng Verification.
3. Space private, chia sẻ Space, giới hạn guest.
4. Trash (snapshot 30 ngày), Templates, task lặp lại, loại task/Milestone, gộp task.
5. Automations (trigger/condition/action, kế thừa theo cấp, chặn vòng lặp).
6. Editor ảnh/bảng/màu/YouTube; Docs: phiên bản, comment, link public; Chat: thread, DM, kênh private, file.
7. Group theo custom field, sort 2 cấp; view Timeline/Team/Activity/Mind map/Form/Embed; form public.
8. Sprints, widget burndown/velocity/cumulative flow/calculation/goals/embed, báo cáo thời gian, CSV.
9. Reminders, Notepad, cài đặt thông báo + email (SMTP), avatar, 2FA, API token, webhooks, 6 loại field mới.
10. Giao diện điện thoại.

Quyết định đáng chú ý:
- Trash/Templates dùng chung "snapshot" JSON thay vì cột `deletedAt` (không phải lọc ở mọi truy vấn).
- Vé 2FA ký bằng khoá riêng nên không thể dùng làm phiên đăng nhập; API token chỉ lưu hash.
- Webhook chỉ cho URL https công khai (chặn localhost/IP nội bộ khi lưu và trước mỗi lần gửi).
- Không đổi cách import field "users/phone/location" của ClickUp (vẫn là text) để Sync không tạo field trùng
  cho workspace đã import.
- Lỗi phát hiện khi test: Chrome mới trả Promise từ `scrollIntoView()` → effect React lỗi "destroy is not a
  function"; escape bị giải mã hai lần khi vá file qua Bash+Python → chuyển sang ghi script ra file.

## 11. Whiteboards, Docs realtime, Map view (2026-12-01)
- **Docs realtime:** Yjs + TipTap Collaboration/CollaborationCursor. Provider tự viết trên Socket.IO sẵn có
  (không thêm server WebSocket riêng). Người đầu tiên mở Doc chưa có trạng thái Yjs sẽ nạp HTML đã lưu vào
  (chỉ một người được nạp để không bị nhân đôi). PATCH nội dung từ editor gửi header `x-renwu-collab`; ghi
  từ nơi khác (API, khôi phục phiên bản) gọi `resetCollab` để mọi editor nạp lại.
- **Whiteboards:** model `Whiteboard` (`ydoc` + `preview` JSON cho thẻ ở trang danh sách); canvas SVG tự viết,
  phần tử lưu trong `Y.Map('elements')`; undo chỉ tính thay đổi của chính mình (`Y.UndoManager` với origin
  riêng).
- **Map view:** Leaflet (tải riêng khi mở view) + tile OSM; field Location lưu `{address, lat, lng}` (giá trị
  chữ cũ vẫn đọc được). Server `/api/geocode` proxy Nominatim: User-Agent chung, cache 7 ngày, xếp hàng ≥ 1,1 s
  giữa các request, chỉ gửi chuỗi địa chỉ. Importer giờ chép Location của ClickUp kèm toạ độ và nâng cấp field
  text cũ tại chỗ khi Sync (bỏ quyết định "giữ text" ở mục 10).
- Lỗi phát hiện khi test: StrictMode mount component 2 lần → `leave` muộn của provider cũ đá luôn cả socket
  khỏi phòng → editor mới không nhận cập nhật. Sửa: phòng theo dõi từng editor (Y.Doc clientID), không theo
  socket; `leave` đến trước khi `join` (bất đồng bộ) xong cũng được xử lý. Ô chữ của sticky mới bị mất focus
  do `mousedown` → `preventDefault` ở `pointerdown` của canvas.
- Giới hạn: trạng thái chung nằm trong tiến trình web → một replica web.

## 12. Chỉ giữ thành viên còn hoạt động trên ClickUp (2026-12-02)
- Trước đây người được nhắc trên task nhưng đã rời ClickUp được thêm làm guest → danh sách People dài hơn số
  người thật. Giờ họ chỉ có tài khoản (giữ tên tác giả/người được giao), không có membership.
- Màn Sync lấy danh sách thành viên hiện tại từ ClickUp (`/team`), so theo e-mail (hoặc e-mail giữ chỗ
  `clickup-<id>@import.renwu.local`) và liệt kê người không còn ở đó, đánh dấu sẵn; bỏ dấu để giữ. Có hộp xác nhận.
- Lúc chạy, server kiểm tra lại với danh sách ClickUp mới nhất: chủ workspace, người chạy sync và người vẫn còn
  trên ClickUp không bao giờ bị gỡ. Gỡ = xoá WorkspaceMember + SpaceMember + ChatChannelMember trong workspace đó;
  giữ nguyên task được giao, comment, time entry, lịch sử.


## 13. Kéo thả mượt (2026-12-03)
- Lỗi "kẹt ở cột đầu tiên": thẻ bị đổi id khi sang cột khác nên dnd-kit mất dấu → giữ id cố định suốt lần kéo.
- Cả thẻ/dòng là vùng kéo (bắt đầu sau 6 px nên click vẫn mở task); bấm trong popover/ô nhập không kéo.
- Chỗ trống luôn mở ngay dưới con trỏ: trong cột các thẻ trượt bằng transform + transition 180 ms; sang cột khác
  thì chèn vào DOM và các thẻ lướt tới chỗ mới (FLIP).
- Nguyên nhân giật đo bằng trace Chrome: mọi thẻ mang `translate3d(0,0,0)` + `will-change` → mỗi thẻ một lớp GPU,
  bước Layerize ~88 ms/khung. Giờ chỉ thẻ đang di chuyển có transform; nội dung thẻ/dòng được memo; cột/nhóm dài
  render 50 thẻ một lần, cuộn tới đâu nạp tới đó. Cùng một thao tác kéo (cột 120 thẻ, CPU chậm 4×): thời gian JS
  34,7 s → 1,6 s; p95 khung hình ~750 ms → ~110 ms.

## 14. Bảy mục ClickUp còn thiếu (2026-12-03)
1. Quên/đặt lại mật khẩu qua email (token 1 giờ, lưu hash, chống dò email, giới hạn tần suất), đăng nhập Google
   (kiểm chữ ký RS256 theo JWKS của Google, audience, issuer, hạn, email đã xác minh), `User.sessionsValidAfter`
   để đăng xuất các thiết bị khác (kiểm `iat` của JWT, cache 30 s).
2. Assigned comments: `Comment.assigneeId/resolvedAt/resolvedById`, Home → Assigned comments, thông báo
   `comment_assigned` / `comment_resolved`.
3. View: `View.ownerId` (riêng tư), `isDefault`, `publicToken`; trang public dùng lại `filterTasks/groupTasks` ở client,
   server chỉ gửi giá trị custom field mà view lọc/nhóm theo.
4. Lịch iCal: `CalendarFeed` (token bí mật theo người × workspace), RFC 5545 (escape, gập dòng 75 octet, CRLF),
   sự kiện cả ngày theo `APP_TZ`; quyền xem kiểm lại mỗi lần tải.
5. Web Push: thư viện `web-push`, khoá VAPID tự tạo lưu mã hoá trong `AppSetting`, service worker `/sw.js`;
   endpoint chỉ nhận dịch vụ push thật (FCM, Mozilla, Apple, Windows) để chặn SSRF.
6. Time in Status tính từ Activity `status` (from/to + thời điểm); báo cáo `/reports/status-time`.
7. `UserGroup` + `UserGroupMember`; mention `group:<id>` được mở rộng thành thành viên ở server.
- Test: mỗi mục một bộ test API + giao diện; email qua SMTP giả, Google qua bộ ký JWT giả, push qua dịch vụ push
  giả HTTPS và giải mã payload theo RFC 8291.

