import { Fragment } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import "./Breadcrumb.css";

/**
 * Breadcrumb dùng chung: nhận danh sách items, item cuối là trang hiện tại.
 *
 * Mỗi item có thể là:
 * - `{ label, icon?, to }` — link nội bộ (react-router Link)
 * - `{ label, icon?, onClick }` — nút bấm
 * - `{ label, icon? }` — văn bản (item cuối / trang hiện tại)
 *
 * @param {{
 *   items?: Array<{
 *     key?: string,
 *     label: string,
 *     icon?: Function,
 *     to?: string,
 *     onClick?: Function,
 *   }>,
 *   separator?: React.ReactNode,
 *   ariaLabel?: string,
 *   className?: string,
 * }} props
 */
const Breadcrumb = ({
    items = [],
    separator = <ChevronRight size={12} />,
    ariaLabel = "Breadcrumb",
    className = "",
}) => {
    if (!Array.isArray(items) || items.length === 0) return null;

    return (
        <nav
            className={`common-breadcrumb ${className}`.trim()}
            aria-label={ariaLabel}
        >
            <ol className="common-breadcrumb-list">
                {items.map((item, index) => {
                    const isLast = index === items.length - 1;
                    const Icon = item.icon;
                    const content = (
                        <>
                            {Icon && <Icon size={13} className="common-breadcrumb-icon" />}
                            <span className="common-breadcrumb-label">{item.label}</span>
                        </>
                    );
                    const key = item.key ?? `${item.label}-${index}`;

                    let node;
                    if (!isLast && item.to) {
                        node = (
                            <Link to={item.to} className="common-breadcrumb-link">
                                {content}
                            </Link>
                        );
                    } else if (!isLast && item.onClick) {
                        node = (
                            <button
                                type="button"
                                className="common-breadcrumb-link"
                                onClick={item.onClick}
                            >
                                {content}
                            </button>
                        );
                    } else {
                        node = (
                            <span
                                className="common-breadcrumb-current"
                                aria-current={isLast ? "page" : undefined}
                            >
                                {content}
                            </span>
                        );
                    }

                    return (
                        <Fragment key={key}>
                            <li className="common-breadcrumb-item">{node}</li>
                            {!isLast && (
                                <li
                                    className="common-breadcrumb-sep"
                                    aria-hidden="true"
                                >
                                    {separator}
                                </li>
                            )}
                        </Fragment>
                    );
                })}
            </ol>
        </nav>
    );
};

export default Breadcrumb;
