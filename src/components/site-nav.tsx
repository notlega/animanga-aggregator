import { Link, useRouterState } from "@tanstack/react-router";

const NAV_ITEMS: { label: string; to: string }[] = [
  { label: "search", to: "/" },
  { label: "browse", to: "/browse" },
  { label: "for you", to: "/for-you" },
  { label: "library", to: "/library" },
];

/**
 * primary site navigation, active state derived from the pathname so
 * /library/conflicts keeps library highlighted
 *
 * @returns the nav element
 */
export function SiteNav() {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  const active = (to: string) =>
    to === "/" ? pathname === "/" : pathname.startsWith(to);

  return (
    <nav aria-label="Primary">
      <ul className="flex items-center gap-4 text-sm">
        {NAV_ITEMS.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              aria-current={active(item.to) ? "page" : undefined}
              className={
                active(item.to) ? "text-accent" : "text-muted hover:text-text"
              }
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
