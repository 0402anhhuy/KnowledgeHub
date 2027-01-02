package com.knowledgehub.config;

import com.knowledgehub.security.ApiKeyAuthFilter;
import com.knowledgehub.security.JwtAuthenticationFilter;
import com.knowledgehub.security.McpTokenAuthenticationFilter;
import com.knowledgehub.security.RagServiceApiKeyFilter;
import com.knowledgehub.security.V1ApiKeyCodec;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.knowledgehub.repository.UserRepository;
import jakarta.servlet.DispatcherType;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

@Configuration
public class SecurityConfig {

    @Bean
    SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            JwtAuthenticationFilter jwtAuthenticationFilter,
            McpTokenAuthenticationFilter mcpTokenAuthenticationFilter,
            RagServiceApiKeyFilter ragServiceApiKeyFilter,
            V1ApiKeyCodec v1ApiKeyCodec,
            UserRepository userRepository,
            ObjectMapper objectMapper,
            com.knowledgehub.common.RequestIdFilter requestIdFilter) throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        // SSE/StreamingResponseBody kết thúc bằng một ASYNC dispatch,
                        // filter chain chạy lại nhưng JwtAuthenticationFilter
                        // (OncePerRequestFilter) không chạy lại → SecurityContext rỗng
                        // và anyRequest().authenticated() ném AuthorizationDeniedException
                        // sau khi response đã commit. Request gốc đã được authorize nên
                        // chỉ cần permit dispatch ASYNC.
                        .dispatcherTypeMatchers(DispatcherType.ASYNC).permitAll()
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        .requestMatchers(
                                "/api/auth/login",
                                "/api/auth/register",
                                "/api/auth/refresh",
                                "/api/auth/send-otp",
                                "/api/auth/verify-otp",
                                "/api/health",
                                "/error",
                                "/api/internal/**",
                                "/api/rag/documents/**",
                                "/api/rag/documents",
                                "/api/rag/chunks",
                                "/api/rag/document-context",
                                "/api/rag/ingest/**")
                        .permitAll()
                        .requestMatchers("/api/admin/**").hasRole("ADMIN")
                        // API quản lý AI provider (/api/v1): mọi user đã đăng nhập đều dùng được
                        // (xác thực bằng cặp X-User-Id + X-API-Key, ApiKeyAuthFilter set ROLE từ DB).
                        .requestMatchers("/api/v1/providers/**", "/api/v1/chat").hasAnyRole("USER", "ADMIN")
                        .anyRequest().authenticated())
                .addFilterBefore(
                        new ApiKeyAuthFilter(v1ApiKeyCodec, userRepository, objectMapper),
                        UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(ragServiceApiKeyFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(mcpTokenAuthenticationFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(requestIdFilter, UsernamePasswordAuthenticationFilter.class);
        return http.build();
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }
}