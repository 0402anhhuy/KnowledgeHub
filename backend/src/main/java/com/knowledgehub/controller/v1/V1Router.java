package com.knowledgehub.controller.v1;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.PathMatchConfigurer;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Router chung cho toàn bộ API phiên bản v1 của Spring backend.
 *
 * <p>Mọi controller trong package {@code controller.v1} khai báo đường dẫn
 * <b>không có</b> tiền tố {@code /api/v1}; tiền tố được gắn tại đây một lần duy
 * nhất. Các endpoint cũ không version (như {@code /api/providers/catalog},
 * {@code /api/users/**}, {@code /api/study/**}) giữ nguyên làm alias tương thích.</p>
 */
@Configuration
public class V1Router implements WebMvcConfigurer {

    public static final String PREFIX = "/api/v1";

    @Override
    public void configurePathMatch(PathMatchConfigurer configurer) {
        configurer.addPathPrefix(PREFIX, handlerType -> handlerType.getPackageName().startsWith("com.knowledgehub.controller.v1"));
    }
}
