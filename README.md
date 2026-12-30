# annum

A year, one dot at a time.

![The year as a grid of dots with emoji on the big days, a bar for each quarter, the days left, and a countdown to each date](docs/annum.png)

annum is a lock screen wallpaper that draws the year as a progress bar. The grid
is seven dots tall and reads left to right. Days gone are white, today is red,
and the rest are grey. Dates you care about become emoji, trips tint their dots,
and the list underneath counts down to each one.

There's a matching desktop for a MacBook Pro 14″ and one for an ultrawide.

![The same day on an iPhone, a MacBook Pro and an ultrawide monitor](docs/screens.png)

[Try it in the browser](https://jakefyesk.github.io/annum/) with your own dates.

GitHub does all the work. Actions renders the images and Pages serves them. An
iOS Shortcut sets today's as your wallpaper each morning, and a LaunchAgent does
the same on a Mac. There's no server to run and nothing to sign up for besides
GitHub.

## How it works

Every day of the year is rendered ahead of time. Your phone works out today's
date and fetches that file, and so does your Mac:

```
https://<user>.github.io/annum/w/<slug>/2027-05-06.png             iPhone, 1290×2796
https://<user>.github.io/annum/w/<slug>/desktop/2027-05-06.png     MacBook Pro 14″, 3024×1964
https://<user>.github.io/annum/w/<slug>/ultrawide/2027-05-06.png   32:10 ultrawide, 3840×1200
```

So there's no scheduled workflow to drift, get dropped under load or switch
itself off after 60 days without a commit. The date is right wherever you are,
because the phone knows its own timezone and a server doesn't.

Each build renders this year and next, about 35 MB for all three screens. One
deploy a year keeps it going.

## Set up your own

You need [Node](https://nodejs.org) 20.9 or later and the
[GitHub CLI](https://cli.github.com), signed in.

1. **Fork this repo**, then in your fork turn on workflows in the *Actions* tab
   and set *Settings → Pages → Source* to *GitHub Actions*.

2. **Clone your fork** and run this inside it. The second line turns on the hook
   that stops you committing your calendar.

   ```bash
   gh repo set-default <user>/annum
   git config core.hooksPath .githooks
   ```

3. **Choose an address nobody can guess.** Make one with `openssl rand -hex 16`,
   save it somewhere, since GitHub won't show it to you again, and paste it into:

   ```bash
   gh secret set ANNUM_SLUG --repo <user>/annum
   ```

4. **Add your dates.** Put them in [the page](https://jakefyesk.github.io/annum/),
   download the JSON, save it in the repo as `config.json`, then:

   ```bash
   node scripts/events.mjs push
   node scripts/events.mjs deploy
   ```

   The build won't publish your dates without a slug. Within ten minutes
   today's image is at
   `https://<user>.github.io/annum/w/<slug>/<today>.png`.

5. **Set up the phone.** In Shortcuts, make an Automation for Time of Day,
   6:00 AM, Daily, Run Immediately, with a new shortcut that has two actions:

   - **Get Contents of URL.** Paste your wallpaper's URL, then replace the date
     with the `Current Date` variable and set its format to `yyyy-MM-dd`.
   - **Set Wallpaper Photo**, for the Lock Screen. Tap the arrow and turn off
     both *Crop to Subject* and *Show Preview*, or iOS crops the image and asks
     you to confirm it every morning.

6. **Set up the Mac.** Run this from the clone, and paste the phone's URL when it
   asks, with or without the date:

   ```bash
   sh mac/annum.sh install
   ```

   It gives an ultrawide screen its own image and every other screen the
   MacBook's, and puts the right one back within a minute when you plug in a
   display, deploy a change or wake the Mac after midnight. macOS shows a
   *Background Items Added* notice and asks for no permissions. It only changes
   the Space in front, so other Spaces catch up when you switch to them. The log
   is `~/Library/Logs/annum.log`, and `sh mac/annum.sh uninstall` removes
   everything.

## Editing dates

```bash
node scripts/events.mjs list
node scripts/events.mjs add 2027-10-31 "Halloween" 🎃
node scripts/events.mjs add 2027-07-04 "Something" --private
node scripts/events.mjs rm "Halloween"
node scripts/events.mjs range 2027-12-20 2027-12-31
node scripts/events.mjs deploy
```

Each edit reads the config from GitHub, changes it, writes it back and leaves a
copy in `config.json`, which git ignores. If GitHub can't be read, nothing is
written. To change anything else, `pull`, edit `config.json`, then `push`. Push
before you use `add` or `rm` again, since they start from what GitHub has.

## Config

```jsonc
{
  "redactLabels": false,
  "quarters": true,
  "layout": { "top": 1180, "shape": "circle", "markerScale": 1.2 },
  "footer": { "showYear": true, "maxMilestones": 12 },
  "desktop": {
    "layout": { "top": "auto", "balance": 1.25, "corners": 2 },
    "footer": { "columns": 3, "safeBottom": 260 }
  },
  "milestones": [
    { "date": "2027-10-31", "label": "Halloween", "emoji": "🎃" },
    { "date": "2027-07-04", "private": true, "publicLabel": "Countdown" }
  ],
  "ranges": [
    { "start": "2027-12-20", "end": "2027-12-31", "color": "#3D7EFF" }
  ]
}
```

| Key | What it does |
|---|---|
| `milestones` | Dates that get an emoji in the grid and a line in the list |
| `ranges` | Runs of days in a colour. While one is under way it covers today's red dot too |
| `years` | Years to render. Leave it out for this year and next, counted from the build |
| `private`, `publicLabel` | Drops a milestone's label from the image, and draws another in its place if you give one |
| `redactLabels` | `true` treats every milestone as private |
| `quarters` | `false` leaves out the four bars |
| `layout.top` | Where the block starts, in pixels. 1180 clears the clock and widgets on an iPhone 14 Pro Max, the size the phone image is drawn for |
| `layout.shape` | `circle` or `square` dots |
| `layout.markerScale` | Emoji size against the space between dots |
| `footer.showYear` | `false` leaves out the days left in the year |
| `footer.maxMilestones` | The longest the list gets. The oldest past dates go first |
| `desktop`, `ultrawide` | `layout` and `footer` for that screen, or `false` to skip it |

[docs/layout.md](docs/layout.md) covers how it's all placed, down to why the
MacBook's grid sits slightly above the middle.

Any of the 1,594 emoji in Fluent Emoji works. The build fetches one that isn't in
`emoji/`, and `node scripts/add-emoji.mjs 🎸` keeps a copy so it doesn't have to.
Committing that copy shows people one emoji from your calendar. An emoji that
Fluent doesn't have fails the build, so a blank marker never gets published.

## Privacy

Your wallpaper is a public file. Pages serves it to anyone who has the address,
and it shows your dates, your labels and which weeks you're away. The slug is
what keeps it yours. Nothing links to it, and 32 random characters can't be
guessed. If it gets out, set a new `ANNUM_SLUG`, deploy, and change the address
on your phone and Mac.

For a date you'd rather not spell out, `"private": true` keeps the emoji and the
countdown and drops the words from the image.

The config goes in two places:

| | Store | Why |
|---|---|---|
| `ANNUM_SLUG` | secret | Keeps the wallpapers off a guessable URL |
| `ANNUM_CONFIG` | secret and variable | The build reads the secret. The variable is a copy you can read back |

Only people with access to the repo can read the variable. Still, neither store is
enough alone. Actions prints each step's variables into a log that anyone can
read, and masks only secrets. That put a calendar in a public log
here once, and the run had to be deleted. But a secret can't be read back, so
without the variable `list` would have nothing to show. `scripts/events.mjs`
writes both together, so edit through it. The base64 is only packaging. It isn't
encryption.

A finished build is also a file on GitHub until Pages has taken its copy, and
anyone signed in can download it from a public repo, slug and all. The workflow
deletes it as soon as the deploy ends, which leaves it up for about a minute
instead of a day.

These checks look for a calendar where it shouldn't be:

| Check | Runs | Catches |
|---|---|---|
| `scripts/guard.mjs` | before each commit, once you turn on the hook | a config, a key, an email address or a wallpaper's address |
| `scripts/guard.mjs` | in Actions, before the build | the same, if you skipped the hook. The commit is public by then, so it holds back the site and you have to clean up |
| `scripts/verify-dist.mjs` | in Actions, before the deploy | anything in the site that shouldn't be |

The page where you try it out keeps your dates in the browser. It asks jsDelivr
for the picture of any emoji that isn't in `emoji/`.

Found a leak? [SECURITY.md](SECURITY.md) says how to report it.

## Development

```bash
npm ci
npm run build     # renders into dist/ from config.json, or the example
npm run guard     # the pre-commit check, by hand
npm test
```

`src/calendar.mjs` turns a date and a config into an SVG string and touches
nothing else, no files and no network. The page and the build import the same
module, so the preview is what lands on your screens. Each screen is an entry in
its `DEVICES` table, with a canvas size, safe areas and a `scale` for type that
was drawn for the phone.

A pull request runs the guard, the tests and a full build of the example.

Two things worth knowing before you touch the renderer:

- Use `fontDirs`, not `fontBuffers`. The renderer is built once per image, and
  `fontBuffers` parses the fonts again each time, which takes 355 ms an image
  against 50.
- Use `renderAsync`, not `new Resvg(svg).render()`. The synchronous one never
  frees its pixels, and two years of phone wallpapers alone reached 10.7 GB. The
  async one peaks near 1.2 GB.

## Licence and credits

annum's code is under the [MIT licence](LICENSE). The emoji and the font keep
their own licences, listed below.

The idea comes from [thelifecalendar.com](https://thelifecalendar.com) by
[@luismbat](https://x.com/luismbat) and
[@joao_batalha](https://x.com/joao_batalha). annum is built from scratch, with
its own layout and features.

Emoji are from [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) by
Microsoft, under the [MIT licence](emoji/LICENSE). Type is
[JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), under the
[SIL Open Font License](fonts/OFL.txt).
