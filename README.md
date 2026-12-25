# animanga-recs: a recommendation system for anime and manga

local-first anime and manga catalog with weighted recommendations that run
entirely on your machine. it crawls anilist's public graphql api and mal's
catalog through the jikan-edge mirror, imports the mangabaka nightly dump,
builds a sqlite database, imports your myanimelist (mal) library and scores
recommendations against it at query time. no accounts or cloud = no data to
be sold!

hate crawling? every monday a prebuilt release lands on the github releases
page: the full database and all five provider jsonls, zipped and ready.

## but why?

me no likey other recommendation systems.

animanga-recs analyses the data to produce a result only for you: the
catalog is yours, the weights are yours, and every score comes with a
per-block breakdown you can inspect and tune. dense embeddings sit on top of
the sparse features so semantic neighbours rank alongside exact tag
overlap. you might even hit a diamond mine full of hidden gems!

## how it works

1. **crawl**: anilist and mal media records stream to raw jsonl files in
   `data/raw/`, mangabaka arrives as a nightly dump converted to the same shape
2. **build**: the jsonl files compile into a sqlite database; cross-provider
   duplicate works fold together through a shared id crosswalk
3. **embed**: every work gets a 384-dimension int8 vector from its genres,
   top tags and description
4. **import**: your mal export merges into a library table with per-source
   facts, conflict flagging and a review queue for unmatched titles
5. **recommend**: a weighted engine scores candidates at runtime — genres,
   tags, staff and studios as sparse features, cosine similarity over the
   embeddings as the dense term

crawl is a story worth telling. anilist caps every graphql query at
5000 entries (page × perPage), so a flat page walk can never enumerate more
than 5000 titles. the manga catalog is 150k+. the fix is a static partition
table keyed by format, adult flag and year, disjoint by construction so
nothing is fetched twice. there are, however, two quirks discovered the hard
way: `seasonYear` is null for every manga row (year partitions must bucket by
`startDate` instead), and edge 429s from the nginx/cloudflare front omit the
`Retry-After` header the api-level ones send, so the retry path needs its own
backoff. mal is its own saga: anime and manga ids are separate namespaces
sharing one number range, so every key and fold decision carries the media
type, and the catalog walks in 14 + 16 parallel band shards that retry
transient 5xx responses instead of dying on them.

when two providers describe the same work, a canonical row wins by rank —
anilist first for the richest metadata, then mal, then mangabaka — and the
losers' claims, features and user progress re-home onto it. raw jsonl stays
the immutable source of truth, the database is a disposable derived cache:
schema fixes rerun `build:db` in minutes instead of a recrawl.

## quick start

### path a: download the weekly release

grab `animanga.db.zip` from the latest `data-*` release, unzip it into
`data/`, then:

```bash
pnpm install --frozen-lockfile
cp config.example.json config.json
pnpm import:mal ~/Downloads/animelist_your-id.xml
pnpm dev
```

open [http://localhost:5173](http://localhost:5173). the catalog is
complete; no crawl needed.

### path b: crawl it yourself

```bash
pnpm install --frozen-lockfile
cp config.example.json config.json
pnpm crawl
pnpm build:db
pnpm embed:db
pnpm import:mal ~/Downloads/mangalist_your-id.xml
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

copy the example config and set the type toggles. anilist needs no key, and
disabled types stay out of the catalog build, the library import and the
ui:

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

crawl the types switched on in `config.json` — anilist takes roughly two
hours per type at 1 request / 2.1s, mal walks both namespaces in parallel
band shards:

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

compile the raw jsonl into the database. incomplete crawls are refused
unless you pass `--allow-partial`. `--prune` deletes rows whose jsonl
entries are gone (tombstoning anything your library references), and the
strip flags compose a smaller catalog out of the same raw files:

```bash
pnpm build:db
pnpm build:db --prune
pnpm build:db --prune --exclude-providers mangabaka
pnpm build:db --prune --types manga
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
pnpm unify --apply --prune
```

build the embedding vectors for every work in the catalog:

```bash
pnpm embed:db
```

score one entry against the catalog with your configured weights:

```bash
pnpm rec <internal-id>
```

every command takes `--help`.

## releases

every monday the ci chain crawls all three providers, rebuilds, unifies and
re-embeds the full catalog, then publishes a `data-YYYY-MM-DD` release with
six assets: `animanga.db.zip` and five provider jsonl zips. download the db
for a fresh start or the jsonls to feed a local rebuild — internal ids and
embeddings carry over when you rebuild on top of an existing database.

## verification

```bash
pnpm check
pnpm test
```

`check` runs typecheck plus biome and never mutates files. `fix` (biome's
writer) is kept strictly separate.

## roadmap

1. cross-provider feature union at unify time, so folded works keep every
   provider's genres and tags
2. tachiyomi/mihon backup import alongside the mal xml

## attribution

the code is mit licensed. the catalog data bundled in every release includes
mangabaka content under cc by-nc-sa 4.0. mangabaka attribution lives in the
ui footer and in every dump download's legal table.
