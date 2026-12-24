package com.knowledgehub.config;

import com.knowledgehub.entity.StudyTool;
import com.knowledgehub.repository.StudyToolRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * Đồng bộ catalog Studio tool mặc định vào DB mỗi lần khởi động.
 *
 * <p>
 * Tool nào đã có (theo {@code code}) thì cập nhật label/icon/color/prompt/sort
 * để DB luôn khớp với bản code hiện tại; tool chưa có thì tạo mới. Nhờ vậy dữ
 * liệu nằm trong DB nhưng vẫn tự "migrate" khi đổi seed.
 * </p>
 */
@Component
@RequiredArgsConstructor
public class StudyToolSeeder implements ApplicationRunner {

    private final StudyToolRepository studyToolRepository;

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        for (StudyTool defaults : defaults()) {
            StudyTool tool = studyToolRepository.findByCodeIgnoreCase(defaults.getCode())
                    .orElseGet(StudyTool::new);
            tool.setCode(defaults.getCode());
            tool.setLabel(defaults.getLabel());
            tool.setIcon(defaults.getIcon());
            tool.setColor(defaults.getColor());
            tool.setPrompt(defaults.getPrompt());
            tool.setSortOrder(defaults.getSortOrder());
            tool.setActive(true);
            studyToolRepository.save(tool);
        }
    }

    private static List<StudyTool> defaults() {
        return List.of(
                tool("summary", "Tổng quan tài liệu", "file-text", "blue", 1,
                        "Hãy tóm tắt các điểm chính của tài liệu nguồn."),
                tool("flashcards", "Thẻ ghi nhớ", "layers", "amber", 2,
                        "Hãy tạo bộ thẻ ghi nhớ (mặt trước / mặt sau) từ các nguồn tài liệu."),
                tool("quiz", "Bài kiểm tra", "list-checks", "green", 3,
                        "Hãy tạo bài kiểm tra ngắn kèm đáp án từ các nguồn tài liệu."),
                tool("mindmap", "Bản đồ tư duy", "network", "purple", 4,
                        "Hãy dựng bản đồ tư duy dạng cây cho nội dung chính."),
                tool("presentation", "Bản trình bày", "presentation", "rose", 5,
                        "Hãy lập dàn ý bản trình bày theo từng slide."),
                tool("datatable", "Bảng dữ liệu", "table", "teal", 6,
                        "Hãy trích các dữ kiện thành bảng: khái niệm | giải thích | ví dụ."),
                tool("compare", "So sánh tài liệu", "table", "blue", 7,
                        "Hãy so sánh các tài liệu nguồn thành bảng có tiêu chí rõ ràng."));
    }

    private static StudyTool tool(
            String code, String label, String icon, String color, int sortOrder, String prompt) {
        StudyTool tool = new StudyTool();
        tool.setCode(code);
        tool.setLabel(label);
        tool.setIcon(icon);
        tool.setColor(color);
        tool.setSortOrder(sortOrder);
        tool.setPrompt(prompt);
        tool.setActive(true);
        return tool;
    }
}
