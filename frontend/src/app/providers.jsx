import { ToastProvider } from "@/context/ToastContext.jsx";
import { ThemeProvider } from "@/context/ThemeContext.jsx";
import { ChatStreamProvider } from "@/context/ChatStreamContext.jsx";

export const AppProviders = ({ children }) => {
    return (
        <ThemeProvider>
            <ToastProvider>
                {/* Giữ stream chat ở tầng trên routing: đổi trang/chat không cắt
                    câu trả lời đang chạy. */}
                <ChatStreamProvider>{children}</ChatStreamProvider>
            </ToastProvider>
        </ThemeProvider>
    );
};
