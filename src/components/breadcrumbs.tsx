import { Link } from "@tanstack/react-router";

export interface Crumb {
  /** display text */
  label: string;
  /** target href, omitted on the current page */
  to?: string;
}

/**
 * breadcrumb trail per the apg pattern, the last entry is the current page
 *
 * @param props - the ordered crumbs, current last
 * @returns the breadcrumb nav
 */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  if (items.length === 0) {
    return null;
  }

  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex items-center gap-1.5 text-sm text-muted">
        {items.map((item, index) => {
          const last = index === items.length - 1;

          return (
            <li key={item.label} className="flex items-center gap-1.5">
              {index > 0 && (
                <span aria-hidden="true" className="text-muted">
                  /
                </span>
              )}
              {last || item.to === undefined ? (
                <span
                  aria-current={last ? "page" : undefined}
                  className="text-text"
                >
                  {item.label}
                </span>
              ) : (
                <Link to={item.to} className="hover:text-accent">
                  {item.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
