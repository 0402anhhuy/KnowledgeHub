# RAG Chatbox — Frontend

React 19 + Vite. Chỉ có hai màn hình: **Chat** và **Sources**.

## Cấu trúc

```
src/
├── app/
│   ├── App.jsx              router: /login, /register, / (chat), /sources
│   ├── ChatboxApp.jsx       shell: topbar + tự tạo/lấy notebook (workspace)
│   └── providers.jsx        ThemeProvider + ToastProvider
├── api/                     client (JWT + refresh), auth, documents, study, academyProjects
├── components/              ui dùng chung: modal, toast, tooltip, theme, selector, icon tài liệu
├── features/
│   ├── auth/                Login / Register
│   └── chatbox/
│       ├── conversations/   màn hình Chat (sources panel + Studio tools + notes)
│       └── documents/       màn hình Sources (upload + preview PDF/DOCX/XLSX/PPTX/MD)
├── hooks/ lib/ styles/
```

## Lệnh

```bash
npm install     # cài dependency
npm run dev     # dev server -> http://localhost:5173
npm run build   # build production -> dist/
npm run lint    # oxlint
```

## Biến môi trường

`VITE_API_URL` — base URL của Spring backend, mặc định `http://localhost:8080/api`.
Tạo file `.env.local` nếu backend chạy ở host/port khác:

```
VITE_API_URL=http://localhost:8080/api
```

## Luồng dữ liệu

- Đăng nhập → lưu session + access/refresh token trong `localStorage` (`src/lib/session.js`).
- `ChatboxApp` gọi `GET /api/academy/projects`; nếu tài khoản chưa có project nào thì
  tạo **My Notebook** (`POST /api/academy/projects`). Project ID chính là `workspaceId`
  mà mọi API sources/chat dùng.
- Màn hình Chat giữ state trong `StudyWorkspaceResponse`:
  `GET /api/study?workspaceId=…` trả về sessions + messages + sources + notes + Studio tools
  trong một payload, các hành động sau đó trả lại đúng shape đó để cập nhật một lần.
