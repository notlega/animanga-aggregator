import type { ReactNode } from "react";

export interface PaginationProps {
  /** current one-based page */
  page: number;

  /** total page count, at least 1 */
  totalPages: number;

  /** builds the link element for a target page */
  makeLink: (page: number) => ReactNode;
}

/**
 * previous and next pager shared by the search, browse and library routes
 *
 * @param props - the page state plus a link builder
 * @returns the pager
 */
export function Pagination({ page, totalPages, makeLink }: PaginationProps) {
  return (
    <nav aria-label="pagination" className="flex items-center justify-between">
      {page > 1 ? makeLink(page - 1) : <span />}

      <span className="text-xs text-muted">
        page {page} of {totalPages}
      </span>

      {page < totalPages ? makeLink(page + 1) : <span />}
    </nav>
  );
}
