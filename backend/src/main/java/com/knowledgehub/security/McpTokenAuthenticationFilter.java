package com.knowledgehub.security;

import com.knowledgehub.entity.User;
import com.knowledgehub.service.interfaces.McpTokenService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Xác thực request bằng Personal Access Token của MCP ({@code rhmcp_...}).
 * Token bị giới hạn scope theo method + path; không được quản lý token hay
 * thay đổi project.
 */
@Component
public class McpTokenAuthenticationFilter extends OncePerRequestFilter {
    public static final String TOKEN_PREFIX = "rhmcp_";

    private final McpTokenService tokenService;

    public McpTokenAuthenticationFilter(McpTokenService tokenService) {
        this.tokenService = tokenService;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return "OPTIONS".equalsIgnoreCase(request.getMethod());
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        String authorization = request.getHeader("Authorization");
        if (authorization == null || !authorization.startsWith("Bearer " + TOKEN_PREFIX)) {
            filterChain.doFilter(request, response);
            return;
        }
        String rawToken = authorization.substring(7).trim();
        var auth = tokenService.authenticate(rawToken);
        if (auth.isEmpty()) {
            writeError(response, HttpServletResponse.SC_UNAUTHORIZED, "Unauthorized");
            return;
        }
        McpTokenService.TokenAuth token = auth.get();
        String path = request.getServletPath();
        if (path == null) path = "";
        List<String> allowedScopes = allowedScopes(request.getMethod(), path);
        if (allowedScopes == null) {
            writeError(response, HttpServletResponse.SC_FORBIDDEN, "Forbidden");
            return;
        }
        Set<String> scopes = new HashSet<>(token.scopes());
        if (allowedScopes.stream().noneMatch(scopes::contains)) {
            writeError(response, HttpServletResponse.SC_FORBIDDEN, "Forbidden");
            return;
        }

        User user = token.user();
        var authority = new SimpleGrantedAuthority("ROLE_" + user.getRole().name());
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(user, null, List.of(authority)));
        filterChain.doFilter(request, response);
    }

    /**
     * Scope cần có cho (method, path). Trả null nếu MCP token không được phép
     * gọi path này; trả danh sách rỗng nghĩa là không yêu cầu scope cụ thể.
     */
    static List<String> allowedScopes(String method, String path) {
        boolean read = "GET".equalsIgnoreCase(method);
        if (path.startsWith("/api/mcp/tokens")) return null;
        if (path.startsWith("/api/auth")
                || path.startsWith("/api/users")
                || path.startsWith("/api/admin")
                || path.startsWith("/api/providers")
                || path.startsWith("/api/internal")) {
            return null;
        }
        if (path.equals("/api/study/search")) {
            return List.of("read", "chat");
        }
        if (path.startsWith("/api/study/sessions/") && path.endsWith("/messages")) {
            return read ? List.of("read") : List.of("chat");
        }
        if (path.startsWith("/api/study")) {
            return read ? List.of("read") : List.of("study", "chat");
        }
        if (path.startsWith("/api/documents")) {
            return read ? List.of("read") : List.of("sources:write");
        }
        if (path.startsWith("/api/academy")) {
            return read ? List.of("read") : null;
        }
        if (path.startsWith("/api/rag") || path.startsWith("/api/skills")) {
            return read ? List.of("read") : null;
        }
        return null;
    }

    private static void writeError(HttpServletResponse response, int status, String message) throws IOException {
        SecurityContextHolder.clearContext();
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.getWriter().write("{\"error\":\"" + message + "\"}");
    }
}
