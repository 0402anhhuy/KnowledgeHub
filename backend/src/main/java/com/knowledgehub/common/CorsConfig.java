package com.knowledgehub.common;

import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/**
 * Cấu hình CORS cho {@code /api/**}.
 *
 * <p>Export {@link CorsConfigurationSource} để Spring Security
 * ({@code http.cors(Customizer.withDefaults())}) dựng {@code CorsFilter} NGAY TRONG
 * security filter chain. Nếu chỉ khai báo qua {@code WebMvcConfigurer.addCorsMappings}
 * thì preflight {@code OPTIONS} bị {@code ApiKeyAuthFilter} / security rules trả
 * 401/403 trước khi tới {@code HandlerMapping}, nên
 * response không có header {@code Access-Control-Allow-Origin} và trình duyệt báo
 * lỗi "Response to preflight request doesn't pass access control check".</p>
 */
@Configuration
public class CorsConfig {

    /** Header client gửi tới (Auth, JSON, idempotency, request-id, và cặp X-User-Id + X-API-Key cho /api/v1). */
    private static final List<String> ALLOWED_HEADERS = List.of(
            "Authorization",
            "Content-Type",
            "Accept",
            "Accept-Language",
            "Idempotency-Key",
            "If-Match",
            "X-Request-ID",
            "X-Requested-With",
            "X-User-Id",
            "X-API-Key");

    private static final List<String> ALLOWED_METHODS =
            List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS");

    private final List<String> allowedOrigins;

    public CorsConfig(
            @Value(
                            "${CORS_ALLOWED_ORIGINS:http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174}")
                    String allowedOrigins) {
        this.allowedOrigins = Arrays.stream(allowedOrigins.split(","))
                .map(String::trim)
                .filter(origin -> !origin.isEmpty())
                .toList();
        if (this.allowedOrigins.isEmpty() || this.allowedOrigins.contains("*")) {
            throw new IllegalStateException("CORS_ALLOWED_ORIGINS must contain explicit origins");
        }
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(allowedOrigins);
        configuration.setAllowedMethods(ALLOWED_METHODS);
        configuration.setAllowedHeaders(ALLOWED_HEADERS);
        configuration.setExposedHeaders(List.of("Location", "Retry-After", "X-Request-ID"));
        configuration.setAllowCredentials(false);
        configuration.setMaxAge(3600L);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", configuration);
        return source;
    }
}
