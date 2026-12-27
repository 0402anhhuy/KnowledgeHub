import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { lazy, useCallback } from "react";
import ChunkBoundary from "@/components/ui/ChunkBoundary.jsx";
import TooltipLayer from "@/components/ui/TooltipLayer.jsx";
import { getSessionUser } from "@/lib/session";
import { useSessionKeepAlive } from "@/hooks/useSessionKeepAlive.js";

// Trang được tách chunk theo route: chỉ tải khi người dùng mở trang đó.
const Login = lazy(() => import("@/features/auth/Login.jsx"));
const Register = lazy(() => import("@/features/auth/Register.jsx"));
const ChatboxApp = lazy(() => import("@/app/ChatboxApp.jsx"));

/** Chỉ cho vào app khi đã đăng nhập; chưa có phiên thì về trang login. */
function RequireAuth({ children }) {
    if (!getSessionUser().id) {
        return <Navigate to="/login" replace />;
    }
    return children;
}

/** Trang auth: đã đăng nhập rồi thì vào thẳng chatbox. */
function GuestOnly({ children }) {
    if (getSessionUser().id) {
        return <Navigate to="/" replace />;
    }
    return children;
}

function App() {
    const navigate = useNavigate();

    // Giữ phiên sống liên tục: tự refresh token khi sắp hết hạn / khi quay lại tab.
    const handleSessionExpired = useCallback(() => {
        navigate("/login", { replace: true });
    }, [navigate]);
    useSessionKeepAlive({ onExpired: handleSessionExpired });

    return (
        <>
            <ChunkBoundary label="Đang mở trang…">
                <Routes>
                    <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
                    <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />

                    {/* Sidebar + các màn hình: Home, Chat, Sources và Galaxy tài liệu. */}
                    <Route path="/" element={<RequireAuth><ChatboxApp /></RequireAuth>} />
                    <Route path="/chat" element={<RequireAuth><ChatboxApp /></RequireAuth>} />
                    <Route path="/sources" element={<RequireAuth><ChatboxApp /></RequireAuth>} />
                    <Route path="/galaxy" element={<RequireAuth><ChatboxApp /></RequireAuth>} />

                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
            </ChunkBoundary>

            {/* Nâng cấp mọi `title` / `data-tooltip` thành tooltip của app. */}
            <TooltipLayer />
        </>
    );
}

export default function AppRoot() {
    return (
        <Router>
            <App />
        </Router>
    );
}
