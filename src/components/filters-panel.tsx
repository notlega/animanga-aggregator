import { Switch } from "@components/ui/switch";
import {
  ANIME_FORMATS,
  type CatalogSearchParams,
  COUNTRIES,
  type FacetOption,
  type FilterKey,
  filterChips,
  MANGA_FORMATS,
  SCORE_FLOORS,
  STATUSES,
  TYPES,
  toFilters,
} from "@lib/filters";
import { useEffect, useRef, useState } from "react";

/** facet select fields with fixed option lists */
const FACET_SELECTS: {
  key: FilterKey;
  label: string;
  options: FacetOption[];
}[] = [
  { key: "type", label: "type", options: TYPES },
  { key: "status", label: "status", options: STATUSES },
  { key: "country", label: "country", options: COUNTRIES },
];

/**
 * year range input pair committed on blur so partial typing never snaps
 *
 * @param props - the bound value, the change handler and the field label
 * @returns the two year inputs
 */
function YearInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
}) {
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));

  useEffect(() => {
    setDraft(value === undefined ? "" : String(value));
  }, [value]);

  const commit = () => {
    if (draft === "") {
      onChange(undefined);

      return;
    }

    const parsed = Number(draft);

    if (Number.isInteger(parsed) && parsed >= 1917 && parsed <= 2100) {
      onChange(parsed);
    } else {
      setDraft(value === undefined ? "" : String(value));
    }
  };

  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}

      <input
        type="number"
        inputMode="numeric"
        min={1917}
        max={2100}
        placeholder="----"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commit();
          }
        }}
        className="h-8 w-20 rounded border border-border bg-page px-2 text-sm text-text focus:border-accent focus:outline-none"
      />
    </label>
  );
}

/**
 * facet select for one option list
 *
 * @param props - the field key, label, option list, value and change handler
 * @returns the select
 */
function FacetSelect({
  fieldKey,
  label,
  options,
  value,
  onChange,
}: {
  fieldKey: FilterKey;
  label: string;
  options: FacetOption[];
  value: string | undefined;
  onChange: (key: FilterKey, value: string | undefined) => void;
}) {
  return (
    <div className="flex flex-col gap-1 text-xs text-muted">
      <span>{label}</span>

      <select
        aria-label={label}
        value={value ?? ""}
        onChange={(event) =>
          onChange(
            fieldKey,
            event.target.value === "" ? undefined : event.target.value,
          )
        }
        className="h-8 rounded border border-border bg-page px-2 text-sm text-text focus:border-accent focus:outline-none"
      >
        <option value="">any</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * shared filter toolbar for the search and browse surfaces
 *
 * tier 1 sits outside the disclosure, tier 2 facets open behind the toggle
 * and close on escape with focus returned to it
 *
 * @param props - the url params, sort state and change handlers
 * @returns the filter panel
 */
export function FiltersPanel({
  params,
  sort,
  sorts,
  genreOptions,
  formatType,
  hiddenKeys = [],
  enabledTypes,
  onChange,
  onSort,
  onReset,
}: {
  params: CatalogSearchParams;
  sort: string | undefined;
  sorts: FacetOption[];
  genreOptions: string[] | undefined;
  /** media types the site scope allows, all types when omitted */
  enabledTypes?: string[];
  /** the type whose format list applies, defaults to the type facet */
  formatType?: "anime" | "manga";
  /** facet keys the surface renders elsewhere or cannot use */
  hiddenKeys?: FilterKey[];
  onChange: (
    key: FilterKey,
    value: string | number | boolean | undefined,
  ) => void;
  onSort?: (value: string) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  const chips = filterChips(params);
  const filters = toFilters(params);
  const activeCount = chips.length;

  useEffect(() => {
    if (!open) {
      return;
    }

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };

    document.addEventListener("keydown", closeOnEscape);

    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  const formatOptions =
    (formatType ?? filters.type) === "manga" ? MANGA_FORMATS : ANIME_FORMATS;
  const visibleSelects = FACET_SELECTS.filter(
    (facet) => !hiddenKeys.includes(facet.key),
  ).map((facet) =>
    facet.key === "type" && enabledTypes !== undefined
      ? {
          ...facet,
          options: facet.options.filter((option) =>
            enabledTypes.includes(option.value),
          ),
        }
      : facet,
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        {sorts.length > 0 && (
          <select
            aria-label="sort"
            value={sort ?? ""}
            onChange={(event) => onSort?.(event.target.value)}
            className="h-8 rounded border border-border bg-page px-2 text-sm text-text focus:border-accent focus:outline-none"
          >
            {sorts.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )}

        <button
          ref={toggleRef}
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((previous) => !previous)}
          className="flex h-8 items-center gap-1.5 rounded border border-border px-2.5 text-sm text-text hover:bg-hover"
        >
          filters
          {activeCount > 0 && (
            <span className="rounded bg-accent px-1.5 text-xs text-page">
              {activeCount}
            </span>
          )}
        </button>

        {activeCount > 0 && (
          <button
            type="button"
            onClick={onReset}
            className="text-sm text-muted hover:text-text"
          >
            reset
          </button>
        )}

        <label
          htmlFor="nsfw-filters"
          className="ml-auto flex items-center gap-1.5 text-sm text-muted"
        >
          show nsfw
          <Switch
            id="nsfw-filters"
            checked={params.nsfw === "true"}
            onCheckedChange={(checked) =>
              onChange("nsfw", checked ? "true" : undefined)
            }
          />
        </label>
      </div>

      {open && (
        <div className="space-y-3 rounded border border-border bg-surface p-3">
          <div className="flex flex-wrap gap-3">
            {visibleSelects.map((facet) => (
              <FacetSelect
                key={facet.key}
                fieldKey={facet.key}
                label={facet.label}
                options={facet.options}
                value={filters[facet.key] as string | undefined}
                onChange={onChange}
              />
            ))}

            {(filters.type !== undefined || formatType !== undefined) && (
              <FacetSelect
                fieldKey="format"
                label="format"
                options={formatOptions}
                value={filters.format}
                onChange={onChange}
              />
            )}

            {genreOptions !== undefined && (
              <FacetSelect
                fieldKey="genre"
                label="genre"
                options={genreOptions.map((value) => ({ value, label: value }))}
                value={filters.genre}
                onChange={onChange}
              />
            )}

            <YearInput
              label="year from"
              value={filters.yearFrom}
              onChange={(value) => onChange("yearFrom", value)}
            />

            <YearInput
              label="year to"
              value={filters.yearTo}
              onChange={(value) => onChange("yearTo", value)}
            />

            <FacetSelect
              fieldKey="minScore"
              label="min score"
              options={SCORE_FLOORS}
              value={
                filters.minScore === undefined
                  ? undefined
                  : String(filters.minScore)
              }
              onChange={(key, value) =>
                onChange(key, value === undefined ? undefined : Number(value))
              }
            />
          </div>
        </div>
      )}

      {activeCount > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => onChange(chip.key, undefined)}
              className="flex items-center gap-1 rounded border border-border bg-surface px-2 py-0.5 text-xs text-text hover:bg-hover"
            >
              {chip.label}: {chip.value}
              <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
