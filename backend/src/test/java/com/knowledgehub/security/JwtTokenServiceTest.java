package com.knowledgehub.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.knowledgehub.entity.User;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class JwtTokenServiceTest {
    // Redacted by VibeFlow for security reasons: the secret value on the line below was replaced before it reached the AI model, so this file does NOT contain the real value. Put the real value back by hand if this file needs it.
    private static final String SECRET = "test-only-secret-with-at-least-32-bytes";

    @Test
    void verifiesIssuedTokenForItsUser() {
        JwtTokenService service = new JwtTokenService(
                SECRET, Duration.ofMinutes(10), Duration.ofDays(30), new ObjectMapper());
        User user = new User();
        user.setId(UUID.randomUUID());

        assertEquals(user.getId(), service.verify(service.issue(user)));
    }

    @Test
    void rejectsTamperedToken() {
        JwtTokenService service = new JwtTokenService(
                SECRET, Duration.ofMinutes(10), Duration.ofDays(30), new ObjectMapper());
        User user = new User();
        user.setId(UUID.randomUUID());
        String[] parts = service.issue(user).split("\\.");
        parts[2] = (parts[2].startsWith("A") ? "B" : "A") + parts[2].substring(1);

        assertThrows(IllegalArgumentException.class, () -> service.verify(String.join(".", parts)));
    }

    @Test
    void acceptsSevenDayLifetime() {
        JwtTokenService service = new JwtTokenService(
                SECRET, Duration.ofDays(7), Duration.ofDays(30), new ObjectMapper());
        User user = new User();
        user.setId(UUID.randomUUID());

        assertEquals(user.getId(), service.verify(service.issue(user)));
    }

    @Test
    void rejectsLifetimeAboveThirtyDays() {
        assertThrows(
                IllegalStateException.class,
                () -> new JwtTokenService(
                        SECRET, Duration.ofDays(31), Duration.ofDays(30), new ObjectMapper()));
    }

    @Test
    void rejectsWeakSigningSecret() {
        assertThrows(
                IllegalStateException.class,
                () -> new JwtTokenService(
                        "too-short", Duration.ofMinutes(10), Duration.ofDays(30), new ObjectMapper()));
    }
}
