package com.knowledgehub.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.knowledgehub.entity.ProviderType;
import com.knowledgehub.service.interfaces.ProviderModelDiscoveryService.DiscoveredModel;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ProviderModelDiscoveryServiceImplTest {

    private HttpServer server;

    @AfterEach
    void tearDown() {
        if (server != null) {
            server.stop(0);
        }
    }

    private String startServer(int status, String body, AtomicInteger calls, AtomicReference<String> authorization)
            throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> respond(exchange, status, body, calls, authorization));
        server.start();
        return "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
    }

    private void respond(
            HttpExchange exchange,
            int status,
            String body,
            AtomicInteger calls,
            AtomicReference<String> authorization)
            throws IOException {
        if (calls != null) {
            calls.incrementAndGet();
        }
        if (authorization != null) {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
        }
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream output = exchange.getResponseBody()) {
            output.write(bytes);
        }
    }

    private ProviderModelDiscoveryServiceImpl service() {
        return new ProviderModelDiscoveryServiceImpl(
                new ObjectMapper(), HttpClient.newHttpClient(), Clock.systemUTC());
    }

    @Test
    void discoversGroqModelsFromOpenAiCompatibleEndpoint() throws IOException {
        AtomicReference<String> authorization = new AtomicReference<>();
        String baseUrl = startServer(
                200,
                """
                {"data":[
                  {"id":"llama-3.3-70b-versatile","context_window":131072},
                  {"id":"qwen/qwen3-32b"}
                ]}
                """,
                null,
                authorization);

        List<DiscoveredModel> models = service().discover(ProviderType.GROQ, "gsk-test", baseUrl);

        assertEquals(2, models.size());
        assertEquals("llama-3.3-70b-versatile", models.get(0).id());
        assertEquals(131072, models.get(0).contextWindow());
        assertEquals("qwen/qwen3-32b", models.get(1).id());
        assertEquals("Bearer gsk-test", authorization.get());
    }

    @Test
    void discoversOpenRouterFreeTextModelsOnly() throws IOException {
        String baseUrl = startServer(
                200,
                """
                {"data":[
                  {"id":"paid/model","name":"Paid Model","pricing":{"prompt":"0.0001","completion":"0.0002"},
                   "architecture":{"input_modalities":["text"],"output_modalities":["text"]}},
                  {"id":"free/text-model","name":"Free Text","context_length":64000,
                   "pricing":{"prompt":"0","completion":"0"},
                   "architecture":{"input_modalities":["text"],"output_modalities":["text"]}},
                  {"id":"free/audio-model","name":"Free Audio","context_length":32000,
                   "pricing":{"prompt":"0","completion":"0"},
                   "architecture":{"input_modalities":["text"],"output_modalities":["audio"]}}
                ]}
                """,
                null,
                null);

        List<DiscoveredModel> models = service().discover(ProviderType.OPENROUTER, "or-test", baseUrl);

        assertEquals(List.of("openrouter/free", "free/text-model"),
                models.stream().map(DiscoveredModel::id).toList());
        assertEquals("Free Text", models.get(1).label());
        assertEquals(64000, models.get(1).contextWindow());
    }

    @Test
    void discoversHuggingFaceModelsWithNestedProviderContext() throws IOException {
        String baseUrl = startServer(
                200,
                """
                {"data":[
                  {"id":"meta-llama/Llama-3.1-8B-Instruct",
                   "architecture":{"input_modalities":["text"],"output_modalities":["text"]},
                   "providers":[{"provider":"novita","context_length":131072}]},
                  {"id":"black-forest-labs/FLUX.1-dev",
                   "architecture":{"input_modalities":["text"],"output_modalities":["image"]},
                   "providers":[{"provider":"fal","context_length":4096}]}
                ]}
                """,
                null,
                null);

        List<DiscoveredModel> models = service().discover(ProviderType.HUGGINGFACE, "hf-test", baseUrl);

        assertEquals(1, models.size());
        assertEquals("meta-llama/Llama-3.1-8B-Instruct", models.get(0).id());
        assertEquals(131072, models.get(0).contextWindow());
    }

    @Test
    void discoversAnthropicModels() throws IOException {
        String baseUrl = startServer(
                200,
                """
                {"data":[{"id":"claude-sonnet-4-5","display_name":"Claude Sonnet 4.5"}]}
                """,
                null,
                null);

        List<DiscoveredModel> models = service().discover(ProviderType.ANTHROPIC, "sk-ant-test", baseUrl);

        assertEquals(1, models.size());
        assertEquals("claude-sonnet-4-5", models.get(0).id());
        assertEquals("Claude Sonnet 4.5", models.get(0).label());
    }

    @Test
    void discoversGeminiGenerateContentModels() throws IOException {
        String baseUrl = startServer(
                200,
                """
                {"models":[
                  {"name":"models/gemini-2.0-flash","displayName":"Gemini 2.0 Flash","inputTokenLimit":1048576,
                   "supportedGenerationMethods":["generateContent"]},
                  {"name":"models/text-embedding-004","displayName":"Embedding",
                   "supportedGenerationMethods":["embedContent"]}
                ]}
                """,
                null,
                null);

        List<DiscoveredModel> models = service().discover(ProviderType.GOOGLE, "gemini-test", baseUrl);

        assertEquals(1, models.size());
        assertEquals("gemini-2.0-flash", models.get(0).id());
        assertEquals("Gemini 2.0 Flash", models.get(0).label());
        assertEquals(1048576, models.get(0).contextWindow());
    }

    @Test
    void returnsEmptyOnHttpError() throws IOException {
        String baseUrl = startServer(500, "{}", null, null);

        List<DiscoveredModel> models = service().discover(ProviderType.GROQ, "gsk-test", baseUrl);

        assertTrue(models.isEmpty());
    }

    @Test
    void cachesByProviderBaseUrlAndApiKey() throws IOException {
        AtomicInteger calls = new AtomicInteger();
        String baseUrl = startServer(
                200,
                """
                {"data":[{"id":"llama-3.3-70b-versatile"}]}
                """,
                calls,
                null);
        ProviderModelDiscoveryServiceImpl service = service();

        service.discover(ProviderType.GROQ, "gsk-one", baseUrl);
        service.discover(ProviderType.GROQ, "gsk-one", baseUrl);
        assertEquals(1, calls.get());

        service.discover(ProviderType.GROQ, "gsk-two", baseUrl);
        assertEquals(2, calls.get());
    }
}
