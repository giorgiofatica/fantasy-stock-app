# The standard crest in White and in Navy

Written by the Planner, 2026-12-25. Code read at `origin/main` `5bc76647`.

**Status: approved to build** (2026-12-25, about 3:10 PM PT: "Yes" to "Do you want me to
start building the White and Navy crests now?"). The same afternoon he approved the Crests
screen with both ("Looks good") and picked the brighter Navy edge in Dark ("Brighter
esge"). All three are in `docs/PRODUCT_RULES.md`, Onboarding. This file was written before
them, as a look and a rule.

## 1. What he ruled, and what he did not

On the Design Lead's board `#call-crest-bars`, asked "Which one do you want: White, Navy, or
keep the green?", he typed: "I think both should be offered. White or navy" (2026-12-25; in
`docs/PRODUCT_RULES.md`, Onboarding, "The standard crest comes in White and in Navy").

| | |
|---|---|
| Ruled | White and Navy are both offered. |
| Read from it | The player picks one. Neither is earned. The green crest goes. |
| Shown with the screen he approved, and not objected to; his words do not name it | Everyone starts on White. People wearing the green crest now are on White. |
| Approved as drawn ("Looks good") | Navy sits beside White under Standard, and either is worn by tapping it and then Wear. |
| Picked ("Brighter esge") | Navy's edge is brighter in Dark. |
| The Planner's readings | Both are named Rookie, with the same line. The collection still counts 20 (21 with Recruiter). Changing between the two plays no reveal. |

The two crests, as drawn on the board (`docs/design/screens/crest-bars-1225.jsx` on
`design/stockade-brand-1224`, `f753e37a`):

| | Shield | Two short bars | Tallest bar | Edge |
|---|---|---|---|---|
| White | `#FFFFFF` | `#505B72` | `#00708E` | `rgba(0,0,0,.28)`, as today |
| Navy | `#060A1F` | `#98A8C5` | `#35EEFF` | `#58698C` in Light, `#98A8C5` in Dark |

The bars keep the shape and place they have in the app today (`lib/crests/crestArt.ts`
`STANDARD_BARS`).

## 2. How the standard crest is stored today

It is a real crest with a real id, not the absence of one.

- **The catalogue.** `crests` has a row `('standard', kind 'standard', sort 1)`
  (`20261216000000_crests_tables.sql:70`). The `kind` check already allows more than one
  row of kind `standard`.
- **Holding it.** Every account gets a `crest_holdings` row for `standard`: at account
  creation by the trigger `crests_on_profile_insert` (`20261216000002:37-62`), for older
  accounts by the backfill (`20261216000008:57-64`), and for anyone both missed by step 2 of
  `crest_award_sweep` (`20261221000000:920-931`).
- **Wearing it.** `user_profiles.worn_crest_id` holds the id of the crest worn, and a
  foreign key makes sure the wearer holds it (`20261216000001:77-82`). The three paths
  above set it to `standard` when it is empty.
- **The check on wearing.** `set_worn_crest(id)` asks one thing: does the caller hold this
  crest (`20261216000005:106-128`). It is the only way a client can change the worn crest.
- **What other people's phones get.** The name reads return the worn crest's id as text.
  A leaver's crest is frozen as an id too (`league_members.frozen_crest_id`).
- **The drawing lives in the app only.** The server stores no colour. The green is three
  constants in `lib/crests/crestArt.ts` (`KIND_FIELD.standard`, `STANDARD_BAR_COLOURS`,
  `STANDARD_OUTLINE`), drawn by `components/crests/CrestMark.tsx:44-66`.

## 3. The design: Navy is a second crest that everyone holds

Navy becomes a second catalogue row, `standard_navy`, of kind `standard`, held by every
account. White keeps the id `standard`.

What follows from that:

- **The wearing check does not change.** Everyone holds Navy, so `set_worn_crest` and the
  foreign key accept it as they are.
- **Nobody's stored crest changes.** People wearing the green crest wear `standard`. The
  new app draws `standard` as White, so they are on White with no data moved.
- **The name reads do not change shape.** They already carry an id.

The other way, one `standard` crest plus a colour stored on the profile, was not chosen. It
would add a second value to every name read, to the leaver's freeze and to every screen
that draws someone else's crest. Its one gain is in section 5.

### The migration (one file, provisional stamp `20270102000000`; the Orchestrator re-stamps)

1. Insert `('standard_navy', 'standard', true, '{}', 2)` into `crests`, `on conflict do
   nothing`. Sort 2 puts it right after White.
2. Give Navy to every account that holds `standard`: source `backfill`, `earned_at` copied
   from that account's `standard` row, `revealed_at = now()`. Not to an account in
   `account_deletions`.
3. Replace `crests_on_profile_insert` so a new account gets both, Navy already marked as
   shown. It still sets the worn crest to `standard`.
4. Replace `crest_award_sweep` with step 2 topping up both. The body is copied whole from
   `20261221000000:891` and only step 2 changes. Step 2 must give Navy per account that
   lacks it, not per account that lacks `standard`: an account can hold White and not Navy
   if a signup lands between steps 2 and 3 of this migration.
5. No change to `set_worn_crest`, to `worn_crest_id`, or to any grant. `create or replace`
   keeps the grants as they are; the file ends with the `proacl` check for the two replaced
   functions anyway.

**Marked as shown on purpose.** The app plays a reveal for any held crest that has no
`revealed_at`. Navy is not earned, so it must never play one.

**Inert until the app ships.** Today's app leaves out any crest id it does not know
(`lib/crests/holdings.ts:46-60`), and its count only counts crests it shows
(`holdings.ts:120-123`). So the migration can go first and change nothing anyone sees.

## 4. The app

- `lib/crests/catalog.ts`: add `standard_navy` to `CREST_IDS` and `CRESTS` (kind
  `standard`, icon `mark`, name and held line as `standard`, never locked).
- `lib/crests/crestArt.ts` and `components/crests/CrestMark.tsx`: the standard crest's
  shield, bars and edge are looked up by crest id, with the two rows of section 1. The
  green constants go.
  - **Navy's edge depends on the theme** (his pick on `#call-crest-edge`, 2026-12-25):
    `#98A8C5` in Dark and `#58698C` in Light. So the edge is looked up by crest id and
    theme, and `CrestMark` passes the theme in. Nothing else about either crest depends on
    the theme.
- `components/crests/CrestReveal.tsx:127` reads the first bar colour for the standard
  reveal. It takes White's.
- `lib/crests/holdings.ts`: `heldCount` and `collectionTotal` count the standard pair once,
  so the count stays "N of 20". `standard_navy` is never offered to the reveal.
- The Crests screen: two tiles under Standard. Wearing either goes through the existing
  sheet and `set_worn_crest`.
- VoiceOver must tell the two apart: "Rookie, White" and "Rookie, Navy" (the Planner's
  reading, his own two words; confirmed by the Design Lead, 2026-12-25). It is spoken in
  three places: the tile, the large worn crest at the top of the Crests screen, and the
  name in the sheet. The name shown on screen stays "Rookie" in all three. The spoken words
  are new, so they go to him in the next copy summary.
- **If the app meets a server without the Navy row** (the migration not applied yet), the
  manager does not hold Navy. The app then hides the Navy tile, the way Recruiter is hidden
  until the server offers it. It never draws Navy as locked: it has no "what earns it" line.

## 5. What an older app shows

An app that does not know `standard_navy` treats it as no crest.

- **An opponent wearing Navy** is drawn with their initials in a disc, as people were drawn
  before crests (`components/sp/Avatar.tsx:81-85`). Their name is unchanged.
- **The Navy wearer's own older phone** leaves Navy out of the collection, shows no crest
  as worn, and draws their own mark as initials.
- **Someone who left a league while wearing Navy** shows the same way.
- White needs nothing: an older app draws `standard` in the old green.

Nothing breaks and nothing is wrong, but a crest is missing for those people.

**Who can meet this:** only phones on a TestFlight build with crests and without this
change. Nothing is on the App Store. If this change is in the first App Store version, no
public player ever sees it. The Planner's recommendation is to accept it on that condition
and build nothing for it.

If it had to be closed, the way is the colour-on-the-profile design of section 3: older
apps would then draw every standard crest in the old green.

## 6. The two must differ with the whole screen grey

The rule (Rules, Onboarding, "A crest is a shield (A)"): two shields differ by more than
colour, through the split of the field, the symbol, or light against dark.

White and Navy have the same symbol and no split, so they differ by **light against dark**
alone. The shared symbol is an exception to "Every crest has its own icon" (Rules,
Onboarding, 2026-11-25), recorded with the ruling: every other crest is told apart by its
icon, and this pair by its shield. Measured from the board's colours, as lightness contrast
(1 to 1 is identical):

| Pair | Contrast |
|---|---|
| White's shield against Navy's shield | 19.6 to 1 |
| White's bars on its shield | 6.8 to 1, and 5.7 to 1 for the tallest |
| Navy's bars on its shield | 8.2 to 1, and 13.8 to 1 for the tallest |
| White's shield on the Light page | 1.1 to 1 |
| Navy's shield on the Dark page | 1 to 1, the same colour |
| Navy's edge on the Dark page | 8.2 to 1 (3.6 to 1 as first drawn) |

- The pair passes: in grey one shield is white and the other near black.
- Each crest blends into one theme's page and is held there by its edge and its bars.
  White does this in Light today. Navy does it in Dark, which is what the Design Lead and
  the Orchestrator told him before he chose.
- In grey White's tallest bar is nearly the same grey as its other two (1.2 to 1). It is
  told apart by its height.
- Against the 20 earned crests both stay distinct in grey: three bars, and no gold rim.

For the build: a test holds the two shields at least 7 to 1 apart in lightness, so a later
recolour cannot bring them together. The Design Lead checked the grey frame at the smallest
size the app draws (20 pt) and inside the blue ring that marks "you", and it passed
(2026-12-25, the Design Lead's account). With the brighter edge he picked (section 4),
Navy's edge on the Dark page is 8.2 to 1, where the first drawing's was 3.6 to 1.

## 7. Tests

Server (PGlite, beside `supabase/tests/crests_*.pglite.test.ts`):

- A new account holds both, wears `standard`, and has nothing waiting to be revealed from
  Navy.
- After the migration every account that held `standard` holds Navy, with the same
  `earned_at`, marked shown. A deleting account holds neither.
- An account given `standard` after step 2 gets Navy from the sweep.
- `set_worn_crest('standard_navy')` succeeds for a holder, and the name reads then return
  `standard_navy` for them.
- A leaver wearing Navy is frozen as `standard_navy`.
- The migration passes `supabase/tests/migration_cli_split.test.ts`.

App (`apps/mobile/tests-deno/crests.test.ts`):

- The catalogue knows `standard_navy`; an unknown id still draws nothing.
- The count is "N of 20" whether the manager wears White or Navy.
- `standard_navy` is never in the list of crests to reveal.
- A manager without a Navy holding gets no Navy tile.
- VoiceOver says "Rookie, White" or "Rookie, Navy" on the tile, on the large worn crest
  and in the sheet, and the visible name is "Rookie" in each.
- The lightness test of section 6.

## 8. Order, and Giorgio's steps

1. **The migration**, alone. Inert. His step: `db push` from the deploy checkout. Then
   check by data, not by the push's output:
   `select crest_id, count(*) from crest_holdings where crest_id in ('standard',
   'standard_navy') group by 1;` The two counts match.
2. **The app.** He approved the Crests screen with both on 2026-12-25. It goes out in a
   build.

The architecture map is regenerated in the first pull request
(`node scripts/gen-architecture.mjs`), and the database snapshot re-captured after the push.

## 9. Still his

- Nothing holds the build.
- The spoken words "Rookie, White" and "Rookie, Navy" have not been shown to him. They go
  in the next copy summary.
- Whether everyone starts on White was shown with the screen he approved and not objected
  to. It is built that way. If he names Navy, it is one line in the signup trigger and no
  data moves.
