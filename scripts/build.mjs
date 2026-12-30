// Renders a year of wallpapers into dist/. Never commits anything; the workflow
// hands dist/ straight to actions/upload-pages-artifact.
import { renderAsync } from '@resvg/resvg-js'
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FLUENT } from '../emoji/source.mjs'
import { renderSVG, resolveDevice, DEVICES } from '../src/calendar.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// Config comes from the ANNUM_CONFIG secret (base64 JSON) in CI, or a local
// gitignored config.json when you're iterating. Never from a tracked file.
function loadConfig() {
  if (process.env.ANNUM_CONFIG) {
    const decoded = Buffer.from(process.env.ANNUM_CONFIG, 'base64').toString('utf8')
    try {
      return JSON.parse(decoded)
    } catch {
      // Fail loudly. A malformed value once turned out to be a captured API
      // error body, which decoded to binary and produced a useless stack trace.
      // But print nothing decoded from it: the log is public, and the runner
      // masks only the secret itself, so a truncated one would show whatever
      // it starts with, which can be a milestone's label.
      console.error('ANNUM_CONFIG is set but is not base64-encoded JSON.')
      console.error(
        `decoded to ${decoded.length} bytes ${decoded.trimStart().startsWith('{') ? 'that start like JSON but do not parse (truncated?)' : 'that are not JSON (an API error body?)'}`
      )
      process.exit(1)
    }
  }
  // Only a missing file means the example. A config.json that doesn't parse
  // stops the build, or it would render a year that isn't yours.
  const local = join(ROOT, 'config.json')
  if (existsSync(local)) return JSON.parse(readFileSync(local, 'utf8'))
  console.warn('no ANNUM_CONFIG and no local config.json — rendering the example')
  return JSON.parse(readFileSync(join(ROOT, 'config.example.json'), 'utf8'))
}

const config = loadConfig()

// resvg has no base directory for relative hrefs, so PNG sprites are inlined
// as data URIs. The browser preview points at the files instead.
const sprites = {}
const cpToChar = (name) =>
  String.fromCodePoint(...name.replace(/\.(png|svg)$/, '').split('-').map((h) => parseInt(h, 16)))
for (const f of readdirSync(join(ROOT, 'emoji'))) {
  if (f.endsWith('.svg')) {
    sprites[cpToChar(f)] = readFileSync(join(ROOT, 'emoji', f), 'utf8')
  } else if (f.endsWith('.png')) {
    sprites[cpToChar(f)] = 'data:image/png;base64,' + readFileSync(join(ROOT, 'emoji', f)).toString('base64')
  }
}

// Config lives in a secret, so an emoji can be added there with no matching
// push. Anything referenced but not vendored is fetched here rather than
// silently degrading to a fallback ring.
const SKIN = /[\u{1F3FB}-\u{1F3FF}]/gu
const bare = (ch) => ch.replace(SKIN, '').replace(/️/g, '')
const known = (ch) => sprites[ch] ?? sprites[bare(ch)] ?? sprites[bare(ch) + '️']

const wanted = [...new Set((config.milestones ?? []).map((m) => m.emoji).filter(Boolean))]
const missing = wanted.filter((ch) => !known(ch))
// CI logs are public, and an emoji in one is a piece of the calendar.
const named = (ch, detail = '') => (process.env.CI ? 'a milestone emoji' : `${ch}${detail}`)

if (missing.length) {
  const index = JSON.parse(readFileSync(join(ROOT, 'emoji', 'fluent-index.json'), 'utf8'))
  const unresolved = []

  await Promise.all(
    missing.map(async (ch) => {
      const path = index[ch] ?? index[bare(ch)] ?? index[bare(ch) + '️']
      if (!path) {
        unresolved.push(`${named(ch)} is not in Fluent`)
        return
      }
      const res = await fetch(`${FLUENT}/${path.split('/').map(encodeURIComponent).join('/')}`)
      if (!res.ok) {
        unresolved.push(`${named(ch, ` — ${path}`)} returned ${res.status}`)
        return
      }
      sprites[bare(ch)] =
        'data:image/png;base64,' + Buffer.from(await res.arrayBuffer()).toString('base64')
      console.log(`fetched a missing sprite for ${named(ch)}`)
    })
  )

  // Better to fail than to publish a year of wallpapers with blank markers.
  if (unresolved.length) {
    console.error('\ncould not resolve every milestone emoji:\n')
    for (const u of unresolved) console.error(`  ✗ ${u}`)
    if (process.env.CI) console.error('\nThis log is public, so it names none. Run the build locally to see which.')
    console.error('\nPick a different emoji, or vendor one into emoji/ by hand.\n')
    process.exit(1)
  }
}

// An unguessable path segment keeps the wallpapers off the guessable Pages URL.
// Without one they're published at /w/, which is fine for the example and
// nothing else, so a real config stops here. So does a slug without a config:
// one of the two secrets has gone, and the example would replace a real year.
// The slug is used as it is or not at all. The log masks only the exact secret,
// so a tidied-up copy would be printed in full.
const SLUG = process.env.ANNUM_SLUG ?? ''
const refuse = (why) => {
  console.error(`${why}\nSee README → Set up your own.`)
  process.exit(1)
}
if (/[^a-zA-Z0-9_-]/.test(SLUG)) refuse('ANNUM_SLUG may only hold letters, digits, - and _.')
if (process.env.ANNUM_CONFIG && !SLUG) {
  refuse('ANNUM_CONFIG is set and ANNUM_SLUG is not, which would put your dates at an address anyone could guess.')
}
if (SLUG && !process.env.ANNUM_CONFIG && !existsSync(join(ROOT, 'config.json'))) {
  refuse('ANNUM_SLUG is set and ANNUM_CONFIG is not, so there is only the example to publish there.')
}

const years = config.years ?? [new Date().getUTCFullYear(), new Date().getUTCFullYear() + 1]

const DIST = join(ROOT, 'dist')
rmSync(DIST, { recursive: true, force: true })
const outDir = join(DIST, 'w', SLUG)

// The phone keeps the URL its Shortcut already points at. Every other device
// gets a folder of its own name beside it, and renders unless the config says
// `"<device>": false`.
const devices = [
  { device: 'phone', dir: outDir },
  ...Object.keys(DEVICES)
    .filter((device) => device !== 'phone' && config[device] !== false)
    .map((device) => ({ device, dir: join(outDir, device) })),
]

const jobs = []
for (const { device, dir } of devices) {
  const { layout } = resolveDevice(config, device)
  mkdirSync(dir, { recursive: true })
  for (const year of years) {
    const start = Date.parse(`${year}-01-01T00:00:00Z`)
    const end = Date.parse(`${year}-12-31T00:00:00Z`)
    for (let t = start; t <= end; t += 86400000) {
      jobs.push({ device, dir, width: layout.width, todayStr: new Date(t).toISOString().slice(0, 10) })
    }
  }
}

const t0 = Date.now()
let bytes = 0

// renderAsync, not new Resvg().render(): the synchronous path never frees its
// pixmap, which leaks ~15 MB per phone wallpaper and ~24 MB per desktop one —
// a year of both is more memory than a runner has. The async path frees it,
// and renders on libuv's thread pool, so a few days can go at once.
let i = 0
async function worker() {
  while (i < jobs.length) {
    const { device, dir, width, todayStr } = jobs[i++]
    const svg = renderSVG({ todayStr, config, device, sprites })
    const image = await renderAsync(svg, {
      fitTo: { mode: 'width', value: width },
      // fontDirs, not fontBuffers — fontBuffers re-parses the fonts on every
      // construction and costs ~7x (355ms vs 50ms per render).
      font: {
        fontDirs: [join(ROOT, 'fonts')],
        defaultFontFamily: 'JetBrains Mono',
        loadSystemFonts: false,
      },
    }).catch((e) => {
      // The async error carries no stack worth reading, so say which image.
      throw new Error(`rendering ${device} ${todayStr}: ${e.message}`)
    })
    const png = image.asPng()
    writeFileSync(join(dir, `${todayStr}.png`), png)
    bytes += png.length
  }
}
// libuv's thread pool holds four by default; more workers would only queue.
await Promise.all(Array.from({ length: 4 }, worker))

console.log(
  `rendered ${jobs.length} wallpapers (${devices.map((d) => d.device).join(' + ')}) across ${years.join(', ')} ` +
    `in ${((Date.now() - t0) / 1000).toFixed(1)}s`
)
console.log(`${(bytes / 1048576).toFixed(1)} MB before quantisation`)
const others = devices.slice(1).map((d) => `${d.device}/`)
console.log(`published under /w/${SLUG || ''}${others.length ? `, with ${others.join(' and ')} beside it` : ''}`)
