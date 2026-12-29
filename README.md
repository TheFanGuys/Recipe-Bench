# The Recipe Bench

Recipe app with 1,200+ recipes, sauces, rubs and drinks, including the full Good Eats (Alton Brown) collection and a Holiday Favorites section. Amounts show in measuring cups and spoons by default (tap "Grams (scale)" for weights). Scale any recipe up or down, adjust for high elevation, build a shopping list, convert units and keep a spice rack. Replaced the old BakingPro app.

**Open it:** https://thefanguys.github.io/Recipe-Bench/

Your data is saved on your phone only (in Safari). It is not stored in this repo. If you used BakingPro in Safari itself, its favorites, shopping list and elevation setting carry over. A home-screen icon keeps its own separate storage, so data from a BakingPro home-screen icon does not.

Single-file app (index.html), no build step. Hosted on GitHub Pages. Upload a new index.html to update it.

## Releasing an update

1. In index.html, find `var UPDATES` and add an entry at the top with a new version `v` (date plus a number, such as 2026-12-25.1) and a short summary `s`.
2. Put the same `v` and `s` in version.json. Phones with the app open then see "A new version is ready", and everyone sees what's new once.
3. For new recipes, add `[date, title, 'id id id']` at the top of `var ADDED`. They show in Newly Added and get a "New" tag for 30 days. Recipes left off the list count as the newest.

The browse-style home page is live. The old skillet home page is still at `?home=classic`. To switch back for everyone, set `FLIX_LIVE` to false in index.html and change the small script at the top of the page to match.
