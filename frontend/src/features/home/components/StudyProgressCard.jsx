import { Layers, ListChecks, RotateCcw } from "lucide-react";
import { BlockError, BlockSkeleton } from "./HomeBits.jsx";

/** Thẻ tiến độ học: thẻ đã học, cần ôn, điểm quiz + nút ôn tập. */
const StudyProgressCard = ({
    progress = null,
    loading = false,
    error = "",
    onRetry,
    onReviewCards,
    onQuiz,
}) => {
    const learnedLabel = progress
        ? `${progress.learnedCards}/${progress.totalCards}`
        : "—";
    const dueLabel = progress ? `${progress.dueCards}` : "—";
    const quizLabel =
        progress && progress.quizAttempts > 0
            ? `${Math.round(progress.quizAverage)}%`
            : "—";
    const reviewLabel =
        progress && progress.dueCards > 0 ? `Ôn ${progress.dueCards} thẻ` : "Ôn thẻ";

    return (
        <section className="home-card home-progress-card" aria-labelledby="home-progress-title">
            <div className="home-card-head">
                <h2 id="home-progress-title">Tiến độ học</h2>
                {onRetry && (
                    <button
                        type="button"
                        className="home-icon-btn"
                        onClick={onRetry}
                        aria-label="Tải lại tiến độ học"
                        title="Tải lại tiến độ học"
                    >
                        <RotateCcw size={14} />
                    </button>
                )}
            </div>

            {loading && <BlockSkeleton variant="stats" />}

            {!loading && error && <BlockError message={error} onRetry={onRetry} />}

            {!loading && !error && (
                <>
                    <div className="home-progress-stats">
                        <div className="home-progress-stat">
                            <strong>{learnedLabel}</strong>
                            <small>thẻ đã học</small>
                        </div>
                        <div className="home-progress-stat">
                            <strong>{dueLabel}</strong>
                            <small>cần ôn</small>
                        </div>
                        <div className="home-progress-stat">
                            <strong>{quizLabel}</strong>
                            <small>điểm quiz</small>
                        </div>
                    </div>

                    <div className="home-progress-actions">
                        <button
                            type="button"
                            className="home-btn home-btn--secondary home-btn--sm"
                            onClick={onReviewCards}
                        >
                            <Layers size={14} />
                            <span>{reviewLabel}</span>
                        </button>
                        <button
                            type="button"
                            className="home-btn home-btn--primary home-btn--sm"
                            onClick={onQuiz}
                        >
                            <ListChecks size={14} />
                            <span>Làm bài kiểm tra</span>
                        </button>
                    </div>
                </>
            )}
        </section>
    );
};

export default StudyProgressCard;
