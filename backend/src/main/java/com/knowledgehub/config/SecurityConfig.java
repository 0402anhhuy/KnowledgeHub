package com.knowledgehub.config;

import com.knowledgehub.security.JwtAuthenticationFilter;
import com.knowledgehub.security.McpTokenAuthenticationFilter;
import com.knowledgehub.security.RagServiceApiKeyFilter;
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
            RagServiceApiKeyFilter ragServiceApiKeyFilter) throws Exception {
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
                        .anyRequest().authenticated())
                .addFilterBefore(ragServiceApiKeyFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(mcpTokenAuthenticationFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class);
        return http.build();
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }
}