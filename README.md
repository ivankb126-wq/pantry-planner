# Pantry Planner

A personal meal-planning web app for Croatia. It plans a week of meals for a
number of people and a weekly budget, using real daily prices from Lidl,
Kaufland, Konzum, Spar and Plodine. The full plan is in [SPEC.md](SPEC.md).

Status: **all milestones done** (price pipeline, 263 ingredients, 456 recipes,
348 of them with a photo, planner engine, the app screens, the living pantry,
works offline and installs on the iPhone home screen, and the milestone 7
extras: real deal check, seasonal produce, shopping mode, sharing the list,
meal prep Sunday, reminders, weekly recap, "I don't have X" and barcode scan),
plus soup to start and a side salad, stores near me, a week of favourites,
a whole-week meal prep and the link with Rep Coach (the gym app).
The week shows one day at a time with a Monday to Sunday strip, or as a whole.

Open it: **https://ivankb126-wq.github.io/pantry-planner/**

## Put it on the iPhone home screen

1. Open the link above in **Safari** on the iPhone.
2. Tap the **Share** button (the square with an arrow, at the bottom).
3. Scroll down and tap **Add to Home Screen**, then **Add**.
4. Open **Pantry** from the home screen. It opens full screen and works
   without internet, using the prices saved the last time it was online.

The home screen app keeps its own data, separate from Safari. To move your
plan, ratings and pantry: in Safari open Settings, **Back up my data**, then
in the home screen app open Settings, **Restore a backup** and pick the file.

## Asking for new recipes and features

Changes are made by asking Claude in a Claude Code session on this
repository. Plain sentences work. Some examples:

- **A new recipe:** "Add a recipe for stuffed peppers (punjene paprike),
  dinner, serves 4, about 60 minutes." Paste a recipe from a book or website
  if you have one. Claude writes it in `recipes/`, runs the recipe check
  (format, ingredients, nutrition) and uploads it. Missing ingredients are
  added to `data/ingredients.yml` with their nutrition and shop search words.
- **A wrong price or product:** "Eggs at Konzum show the wrong product" with a
  screenshot. Claude adjusts the search words for that ingredient.
- **A change to the app:** "Make the shopping list text bigger" or "Add a
  dessert every Sunday". Describe what you see and what you would like
  instead; a screenshot helps.
- **Something broken:** say what you tapped, what you expected and what
  happened, with a screenshot.

Every change is checked automatically on GitHub (tests, recipe check) before
the site updates, and the site updates itself within a few minutes.

## App

[src/app/](src/app) holds the app's state (saved in the browser's IndexedDB on
the phone, with a backup file you can export and restore), the hash router
(`#/plan`, `#/recipes`, `#/recipe/<id>`, `#/cook/<id>`, `#/shopping`,
`#/pantry`, `#/settings`, `#/data`) and the glue to the planner.
[src/screens/](src/screens) has one file per screen and [src/ui/](src/ui) the
shared pieces (icons, sheets, steppers, switches) in the Sunset Night style.
A plan remembers what was in the pantry when it was made, so adding shopping
or cooking during the week does not change that week's list.
Shopping mode (`#/shop`, [src/screens/ShoppingMode.tsx](src/screens/ShoppingMode.tsx))
is the shopping list in big print for the store: items in aisle order,
ticked items move into "In the basket" after a moment, a running total, the
screen stays on, and "Add basket to my pantry" at the end.
"Share" on the shopping list sends what is still to buy (by store and aisle,
with amounts and products) through the phone's share sheet, or copies it
where sharing is not available.
Meal prep Sunday (a switch in Settings, off by default;
[src/planner/prep.ts](src/planner/prep.ts), screen `#/prep`) works out one
hour on Sunday for the next three days: a pot of rice, lentils, quinoa,
bulgur or potatoes shared by two or more meals (rice only for the next two
days), the onions, carrots and peppers they share, and one soup, stew, curry
or pasta sauce cooked whole (never fish). It shows a timeline you can tick
off, and each recipe on the night says what is already done. When the
switch is on, the planner leans a little towards weeks where early meals
share a pot. "Prep the whole week" (a second switch) makes it up to two and a
half hours for Monday to Friday: up to three dishes cooked whole, the grains
for every day and every vegetable that keeps chopped (each only for the days
it keeps). What would not keep until its day goes in the freezer, and the
plan says "move it to the fridge tonight" the evening before.
Link with Rep Coach ([src/app/coach.ts](src/app/coach.ts)): "Training" in
Settings gives one adult a higher calorie and protein goal, typed in or pasted
from Rep Coach. Portions grow with it (above 2200 kcal), and the plan page gets
"Copy this week", which Rep Coach reads with "Paste my week". The apps swap text
because iPhone keeps each Home Screen app's data apart. The build also publishes
`meals.json` (every recipe's calories and protein), which Rep Coach reads.
With Breakfast or Snack off in Meals, the shake and the snack this person eats
outside the plan still go on the shopping list and in the budget (7 days, chosen
in Settings, Training), and each day that passes takes them out of the pantry.
With Snack on, training weeks may use quick protein snacks
([recipes/protein-snacks.json](recipes/protein-snacks.json)), not only batches.
Stores near me: the store picker's "Find stores near me" asks the phone where
it is (rounded to about 100 m, kept on the phone only) and lists the nearest
stores of every chain with their distance. Store positions come from
OpenStreetMap ([pipeline/pantry_pipeline/locate.py](pipeline/pantry_pipeline/locate.py)):
`python -m pantry_pipeline locate-stores` matches each store by street and
house number (or by town) and writes `data/store-locations.json`, which the
price build adds to the store lists. Run it now and then; stores rarely move.
"Why this week looks like this" ([src/app/why.ts](src/app/why.ts)) reads the
planner's choices back from the finished plan in plain words: leftovers,
pots that last, slow weekend dishes, the pantry, real deals, the season.
Swapping a meal ([src/screens/SwapMeal.tsx](src/screens/SwapMeal.tsx)) lists
dishes that fit, each with how the week's shopping total changes. With two or
three stores, the shopping list compares everything in one shop with the
cheapest of each ([src/screens/StoreCompare.tsx](src/screens/StoreCompare.tsx)).
Cooking mode starts with "Get everything out", a tick list of the scaled
amounts. Store badges ([src/ui/StoreIcon.tsx](src/ui/StoreIcon.tsx)) are our
own letters in each chain's colours, not the shops' logos.
A home-screen app left open in the background refreshes itself to a new
version when it comes back, but never while cooking, shopping or prepping
([src/app/update.ts](src/app/update.ts)).
Reminders ([src/app/reminders.ts](src/app/reminders.ts)) show at the top of
the plan when the app is opened, three kinds, each off until switched on in
Settings: what to start the day before, meat or fish to take out of the
freezer for today's or tomorrow's meal, and pantry food that reaches its
use-by date today or tomorrow. "Done" hides one for the day. There is no
push server, so nothing pops up while the app is closed (that would need a
small server, such as a free Cloudflare Worker, sending web push).
The weekly recap (`#/recap`, [src/app/recap.ts](src/app/recap.ts)) adds up a
plan's week: spent against the budget and saved on sales (both from what
went into the pantry with "Add basket to my pantry"; a sale saving is
against the 30-day low, or the usual price where the shop does not publish
it), meals marked cooked, food marked "I threw this away" in the pantry
(with its rough value), and the favourite new dish (a first-time dish with a
thumbs up). When a new plan replaces the week, its recap is kept (last 12
weeks); the plan shows last week's at the start and this week's near the end.
"I don't have X": each ingredient on a recipe page has "Don't have it?",
which lists swaps from [src/lib/substitutes.ts](src/lib/substitutes.ts)
(how much of what replaces it, filtered by diet and dislikes, what you have
at home first) and "Leave it out" for garnishes and spices. From the plan,
the swap is saved on the meal (`subs` on the cooked meal, leftovers follow),
so the shopping list, plan cost, cooking mode and "Mark cooked" all use it.
Barcode scan (`#/scan`, the barcode button in the Pantry) reads EAN/UPC
codes with the camera using [zxing-wasm](https://github.com/Sec-ant/zxing-wasm)
(MIT); its .wasm file is bundled with the app and loaded only on the scan
screen, so it works offline and nothing goes to a CDN. `npm run build` runs
[scripts/barcodes.ts](scripts/barcodes.ts), which turns the store price files
in public/data into `data/barcodes.json` (barcode -> ingredient, package
size, product name; weighed in-store labels and bad check digits are left
out). A barcode not in the list can be taught once and is remembered on the
phone. The number can also be typed in.
[src/app/pantry.ts](src/app/pantry.ts) has the living pantry rules: what a
cooked meal takes (scaled to the people and any leftover meals), soonest
use-by first, items that reach zero leave the shelf, and staples below a
threshold (or used up) are suggested as "Running low".

**Offline.** [src/service-worker.js](src/service-worker.js) is published as
`sw.js` by a small plugin in [vite.config.ts](vite.config.ts), which fills in
the build's file list. App files are saved on install; price data is fetched
fresh when online and the saved copy is used offline (or after 4 seconds on a
slow connection). App icons are drawn by `npm run icons`
([scripts/make-icons.ts](scripts/make-icons.ts)) into `public/icons/`.

## Planner

[src/planner/](src/planner) plans a week from the recipes, one store's prices
and your settings. It buys whole packages (or loose produce by weight), uses
the pantry first, lets lunch be yesterday's dinner (a big pot such as sarma
or grah feeds two lunches), keeps to the budget and a healthy-eating check,
avoids repeats, and prefers liked dishes, sale items and at least one new
dish. Dishes from the last two weeks get a rest, so cheap favourites take
turns. Long dishes get a nudge at weekends, and with "Croatian classic at
weekends" on each plan aims for one Croatian main, new ones first, as long as
the budget allows. Croatian seasonal produce ([src/lib/seasons.ts](src/lib/seasons.ts)) lists
the months each fruit and vegetable is at its best; a dish with a good amount
of one (60 g a serving) gets a small planner nudge and an "In season" chip,
and the plan shows what is in season this month. Sales get a real deal check ([src/lib/deals.ts](src/lib/deals.ts)): the
shops publish each sale item's lowest price in the last 30 days, so a sale
below that is a "Real deal", one above it is "Not really a deal" (and earns
no sale bonus in the planner), and Konzum, which does not publish it, shows
a plain "On sale". Items a store does not list get a
typical price from `data/reference-prices.json`, marked as an estimate.
Settings, Soup and salad adds a small bowl of soup before the main meal (at
the weekend or every day) and a side salad (with the main meal, or with lunch
and dinner). These are their own meals in the plan (`starter` and `side`,
with `with` naming the main they go with), from recipes whose `mealTypes`
include `starter` or `side`. A pot of soup feeds several days, one pot at a
time; a soup that freezes can last the week, and the plan says when to
freeze part of it and when to move it to the fridge. A main-dish soup served
as a starter is half a bowl; soup and salad come on top of a full main. No soup main on a soup day,
no salad main next to a side salad, and summer starters and salads (tomato,
cucumber, courgette) only in their season. `npx tsx scripts/extras-cost.ts`
shows what they add to a week.
Portions lean generous: a light main (under 600 kcal a serving) is cooked
bigger, up to 1.4 servings a person (a breakfast under 380 kcal likewise, up
to two and a half for bars and muffins), servings are always rounded up, and the
plan aims for the full daily energy target (a little over is fine, under is
not). With "Cook once, eat twice" on, weekday lunches from last night's dinner
get a nudge, and a tray of snacks or a cake lasts at most 4 days.
"Plan a week of favourites" builds the week from the main dishes with a heart
or a thumbs up (each once, without their usual two-week rest), topped up with
dishes of the same kind and cuisine; the budget still decides.
Same seed, same plan; a new seed is "Regenerate". To try it on real data:

```bash
npx tsx scripts/try-plan.ts lidl 104 110 1   # chain, store, budget, seed
```

To try 24 households, budgets, diets and stores at once and list anything
that looks wrong (over budget, a diet broken, the same kind of dish twice in
a day):

```bash
npx tsx scripts/plan-matrix.ts
```

## Recipes

Recipes live in [recipes/](recipes) as JSON (one recipe or a list per file),
checked against [recipes/schema.json](recipes/schema.json). Nutrition is never
typed in: it is calculated from [data/ingredients.yml](data/ingredients.yml).
Every recipe has a `family`, the kind of dish (pasta, rice, soup, stew,
curry, oven, pan-grill, salad, bread, eggs, pie, porridge, pancakes, baking,
pudding, fruit, snacks). It drives the type filter, "Similar dishes" and
variety in plans, and makes variations easy: copy a dish of the same family
and change what makes it different. Recipes written from a cookbook or blog
are in our own words and say so in the description ("Inspired by ...").
After adding or changing recipes, run:

```bash
npm run add-recipe-check
```

It checks the format, that every ingredient exists and its unit fits, the
quick/vegetarian/vegan labels, and prints nutrition per serving with warnings
for unusual values.

A recipe that must be started the day before (soaking beans, a marinade,
overnight oats, a dessert that sets) has an "ahead" note in lower case, like
`"ahead": "soak the beans"`. The plan then shows "Tonight: soak the beans for
tomorrow's Grah" the evening before, and the recipe page says "Start the day
before". The recipe check warns when a step starts "The night before" but the
recipe has no "ahead" note.

A step is plain text, or `{ "text": "...", "tip": "..." }` when it helps to
say how to tell it is done ("Done when the onion is soft and golden").
Cooking mode shows the tip under the step. Amounts in a step that should
grow or shrink with the number of people go in braces: `{700 ml}`,
`{2 tbsp}`, `{8}` (for 8 eggs). For 2 people a 4-serving recipe then reads
"350 ml". The cooking timer uses the longest time a step mentions, so write
the main wait as the longest. A recipe can have a free photo:
`"photo"` (a file in `public/photos/`), `"photoCredit"` (author and licence)
and `"photoSource"` (the photo's page). Only use photos whose licence allows
reuse (public domain, CC0, CC BY, CC BY-SA). A photo you take in the app
replaces it on your phone.

## How it works

- **Prices.** Croatian shops publish their price lists every working day. A
  GitHub Actions workflow ([update-prices.yml](.github/workflows/update-prices.yml))
  runs twice a day, downloads the daily archive from
  [cijene.dev](https://cijene.dev), matches products to the ingredients in
  [data/ingredients.yml](data/ingredients.yml) and publishes small JSON files
  with the site. If a chain is missing it tries the shop's own website, and
  if that fails it keeps the last good prices and shows their date.
- **App.** A static web app (Vite, TypeScript, Preact) hosted on GitHub Pages
  and installed on the iPhone home screen. No accounts: your data stays on
  your phone.
- **Prices are orientation prices.** Loyalty-card and app-only discounts may
  not be in the files.

## Folders

| Folder | What is in it |
|---|---|
| `src/` | The web app (`app/` state, `screens/`, `ui/`, `planner/`, `lib/`) |
| `pipeline/` | Python price pipeline and its tests |
| `data/ingredients.yml` | Master ingredient list: nutrition, package sizes, Croatian search words |
| `.github/workflows/` | Checks on every change, and the twice-daily price update and deploy |

## For developers

```bash
npm install
npm run dev          # app on http://localhost:5173 (needs data in public/data)
npm run check        # lint, type check, tests

python -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
PYTHONPATH=pipeline python -m pantry_pipeline build --out public/data --no-crawler
PYTHONPATH=pipeline python -m pantry_pipeline inspect --chain spar --ingredient eggs
python -m pytest pipeline
```

## Data and credits

Dish photos come from [Wikimedia Commons](https://commons.wikimedia.org) and
from Flickr (found through [Openverse](https://openverse.org)), and are public
domain, CC0, CC BY or CC BY-SA. Each one is credited on its recipe page
(author and licence, linked to the photo's own page), and
the recipe file holds the same in `photoCredit` and `photoSource`. The
photos in `public/photos/` are smaller copies (720 px wide) of the originals.

Price data comes from the shops' official price lists, collected by
[cijene.dev](https://github.com/senko/cijene-api) (free for non-commercial
use). This is a personal, non-commercial project. Price data is never
committed to this repository; it is built into the published site.
