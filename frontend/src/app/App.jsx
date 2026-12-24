import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { useCallback } from "react";
import Login from "@/features/auth/Login.jsx";
import Register from "@/features/auth/Register.jsx";
import ChatboxApp from "@/app/ChatboxApp.jsx";
import TooltipLayer from "@/components/ui/TooltipLayer.jsx";
import { getSessionUser } from "@/lib/session";
import { useSessionKeepAlive } from "@/hooks/useSessionKeepAlive.js";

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
