# animanga-aggregator: a recommendation system for anime and manga

local-first anime and manga catalog with weighted recommendations that run
entirely on your machine. it crawls anilist's public graphql api, builds a
sqlite database, imports your myanimelist (mal) library and scores recommendations
against it at query time. no accounts or cloud = no data to be sold!

## but why?

me no likey other recommendation systems.

animanga-aggregator analyses the data to produce a result only for you: the
catalog is yours, the weights are yours, and every score comes with a per-block
breakdown you can inspect and tune. you might even hit a diamond mine full of
hidden gems!

## how it works

1. **crawl**: anilist media records stream to raw jsonl files in `data/raw/`
2. **build**: jsonl compiles into a sqlite database
3. **import**: your mal export merges into a library table with
   per-source facts, conflict flagging and a review queue for unmatched titles
4. **recommend**: a weighted engine scores candidates at runtime: genres,
   tags, staff, studios, each with a configurable weight

crawl is a story worth telling. anilist caps every graphql query at
5000 entries (page × perPage), so a flat page walk can never enumerate more
than 5000 titles. the manga catalog is 150k+. the fix is a static partition
table keyed by format, adult flag and year, disjoint by construction so
nothing is fetched twice. there are, however, two quirks discovered the hard
way: `seasonYear` is null for every manga row (year partitions must bucket by
`startDate` instead), and edge 429s from the nginx/cloudflare front omit the
`Retry-After` header the api-level ones send, so the retry path needs its own
backoff.

raw jsonl is the immutable source of truth, the database is a disposable
derived cache. schema fixes rerun `build:db` in minutes instead of a
60-minute recrawl.

## quick start

from zero to recommendations in one sitting. install and configure:

```bash
pnpm install --frozen-lockfile
cp config.example.json config.json
```

crawl the anilist catalog, roughly two hours per type (the time it takes to
watch six episodes):

```bash
pnpm crawl
```

compile the raw data, then import your mal library export (unzip the archive
first):

```bash
pnpm build:db
pnpm import:mal ~/Downloads/mangalist_your-id.xml
```

start the app and open [http://localhost:5173](http://localhost:5173):

```bash
pnpm dev
```

`pnpm dev` runs the hono api and the vite frontend together. search the
catalog, open a work and read the per-block breakdown under "similar". tune
the weights in `config.json` and watch the recommendations move on the next
page load: scores are computed at query time, nothing is precomputed.

## setup

install packages using pnpm:

```bash
pnpm install --frozen-lockfile
```

copy the example config and fill in what you need. anilist needs no key, a
mal client id is only required for mal pairs:

```bash
cp config.example.json config.json
```

the taxonomy ships pre-seeded at `data/taxonomy.json`. it maps every
provider's raw genres and tags to canonical ids and is hand-editable.
regenerate the seed report only when provider vocabularies change:

```bash
pnpm seed:taxonomy
```

## build commands

crawl whatever is enabled in `config.json` (roughly two hours per type
for the full catalog at 1 request / 2.1s):

```bash
pnpm crawl
```

resume an interrupted crawl from its checkpoint:

```bash
pnpm crawl anilist --type manga --resume data/raw/anilist-manga.jsonl
```

fetch the latest mangabaka dump and convert it to the provider jsonl (an
existing jsonl is gzipped first):

```bash
pnpm import:mangabaka
```

compile the raw jsonl into the database. incomplete crawls are refused unless
you pass `--allow-partial`:

```bash
pnpm build:db
```

import a myanimelist export. unzip the archive first and pass the plain
`.xml`:

```bash
pnpm import:mal ~/Downloads/mangalist_0000000000_-_00000000.xml
```

merge the cross-provider duplicate works unify finds in the id crosswalk.
dry-run by default, `--prune` also deletes the non-canonical rows. rerun
after every `build:db`, a rebuild re-splits the unified works:

```bash
pnpm unify --apply
```

score one entry against the catalog with your configured weights:

```bash
pnpm rec <internal-id>
```

every command takes `--help`.

## verification

```bash
pnpm check
pnpm test
```

`check` runs typecheck plus biome and never mutates files. `fix` (biome's
writer) is kept strictly separate.

## stats

| metric         | value         |
| -------------- | ------------- |
| manga catalog  | 142,393 works |
| crawl duration | ~2h per type  |
| database size  | 193.1 mb      |
| test suite     | 130 tests     |

## roadmap

1. mangabaka ingest + id unification across providers
2. personalised "for you" recs from your library
3. enrichment (mal api, anidb title dump, dense embeddings)

## attribution

mangabaka data is licensed cc by-nc-sa 4.0. attribution lives in the ui
footer and in every dump download's legal table.
