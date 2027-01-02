package com.knowledgehub.common;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Accepts or generates the canonical {@code X-Request-ID} for every request
 * (P1.13 §3.1) and echoes it as a response header. Malformed or oversized
 * client values are replaced rather than echoed.
 */
@Component
public class RequestIdFilter extends OncePerRequestFilter {

    public static final String HEADER = "X-Request-ID";
    public static final String ATTRIBUTE = "requestId";
    private static final String MDC_KEY = "requestId";

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, jakarta.servlet.FilterChain chain)
            throws jakarta.servlet.ServletException, IOException {
        String requestId = resolve(request.getHeader(HEADER));
        request.setAttribute(ATTRIBUTE, requestId);
        response.setHeader(HEADER, requestId);
        MDC.put(MDC_KEY, requestId);
        try {
            chain.doFilter(request, response);
        } finally {
            MDC.remove(MDC_KEY);
        }
    }

    public static String current(HttpServletRequest request) {
        if (request != null) {
            Object value = request.getAttribute(ATTRIBUTE);
            if (value instanceof String string && !string.isBlank()) {
                return string;
            }
        }
        String fromMdc = MDC.get(MDC_KEY);
        if (fromMdc != null && !fromMdc.isBlank()) {
            return fromMdc;
        }
        return UUID.randomUUID().toString();
    }

    private static String resolve(String candidate) {
        if (candidate != null) {
            String trimmed = candidate.trim();
            if (trimmed.length() <= 64) {
                try {
                    return UUID.fromString(trimmed).toString();
                } catch (IllegalArgumentException ignored) {
                    // fall through to generate
                }
            }
        }
        return UUID.randomUUID().toString();
    }
}