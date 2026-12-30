// Edits the dates in the ANNUM_CONFIG variable and secret, so nobody has to
// hand-roll base64.
//
//   node scripts/events.mjs list
//   node scripts/events.mjs add 2027-10-31 "Halloween" 🎃 [--private]
//   node scripts/events.mjs rm "Halloween"
//   node scripts/events.mjs range 2027-12-20 2027-12-31 [#3D7EFF]
//   node scripts/events.mjs pull          # variable -> local config.json
//   node scripts/events.mjs push          # local config.json -> variable
//   node scripts/events.mjs deploy        # trigger the workflow
//
// The variable is not masked in Actions logs, so nothing here ever prints it
// base64-encoded or echoes it into a command line — writes go via stdin.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const LOCAL = join(ROOT, 'config.json')
const VAR = 'ANNUM_CONFIG'

const gh = (args, input) =>
  execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] })

const repo = () => gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim()

const die = (message) => {
  console.error(message)
  process.exit(1)
}

// One field of an API response, or null if GitHub says there's no such thing.
// Any other failure (offline, signed out, rate limited) stops the script.
function lookup(path, field) {
  const res = spawnSync('gh', ['api', path, '--jq', field], { encoding: 'utf8' })
  if (res.error) throw res.error
  if (res.status === 0) return res.stdout.trim()
  if (/\(HTTP 404\)/.test(res.stderr)) return null
  return die(`couldn't read ${path}, so nothing was changed.\n${res.stderr.trim()}`)
}

// Every edit writes back what this returns, so it returns the example only when
// neither store has ever been set. Taking a failed read for an empty calendar
// would let the next edit replace the real one with the example.
function read() {
  const actions = `repos/${repo()}/actions`
  const raw = lookup(`${actions}/variables/${VAR}`, '.value')
  if (raw === null) {
    if (lookup(`${actions}/secrets/${VAR}`, '.name') !== null) {
      die(`the ${VAR} secret is set but its readable copy, the variable, is missing.\n` +
        'Restore config.json from your own copy, then run: node scripts/events.mjs push')
    }
    if (existsSync(LOCAL)) {
      die(`no ${VAR} set yet, but there's a config.json here. To store it, run: node scripts/events.mjs push`)
    }
    console.error(`no ${VAR} set yet — starting from the example`)
    return JSON.parse(readFileSync(join(ROOT, 'config.example.json'), 'utf8'))
  }
  try {
    return JSON.parse(Buffer.from(raw, 'base64').toString('utf8'))
  } catch {
    return die(`the ${VAR} variable isn't base64-encoded JSON, so nothing was changed.`)
  }
}

// The renderer counts days from these. 2027-7-4 would draw NaN, and 2027-02-30
// would land in March.
function checkDates({ milestones = [], ranges = [] }) {
  const dates = [...milestones.map((m) => m.date), ...ranges.flatMap((r) => [r.start, r.end])]
  for (const s of dates.filter((d) => d != null)) {
    const t = Date.parse(`${s}T00:00:00Z`)
    if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) {
      die(`${s} isn't a date written YYYY-MM-DD, so nothing was changed.`)
    }
  }
}

// Two stores, written together and never separately:
//   secret   — what CI reads, because the runner masks secrets in the env block
//              it prints, and this repo's logs are public
//   variable — the readable mirror, because secrets are write-only and there is
//              otherwise no way to answer "what's on the calendar right now?"
// Splitting them is the price of a public repo; writing both here is what keeps
// them honest.
function write(config) {
  checkDates(config)
  delete config._example
  delete config._readme
  const b64 = Buffer.from(JSON.stringify(config)).toString('base64')
  // The local copy first, so `push` can finish the job if GitHub drops out. Then
  // the secret, which is what gets built: if the variable fails after it, the
  // next edit starts from the old variable and can simply be made again.
  writeFileSync(LOCAL, JSON.stringify(config, null, 2) + '\n')
  // gh reads the value from stdin when --body is omitted, which keeps it off
  // the process list and out of shell history. --repo, because in a fork with an
  // upstream remote these two don't follow `gh repo set-default`.
  const target = ['--repo', repo()]
  gh(['secret', 'set', VAR, ...target], b64)
  gh(['variable', 'set', VAR, ...target], b64)
}

const fmt = (config) => {
  const ms = (config.milestones ?? []).slice().sort((a, b) => a.date.localeCompare(b.date))
  const lines = ms.map(
    (m, i) =>
      `  ${String(i).padStart(2)}  ${m.date}  ${(m.emoji ?? ' ').padEnd(2)}  ` +
      `${m.label ?? ''}${m.private ? '   [private]' : ''}`
  )
  const rs = (config.ranges ?? []).map(
    (r, i) => `  ${String(i).padStart(2)}  ${r.start} → ${r.end}  ${r.color ?? ''} ${r.label ?? ''}`
  )
  return [
    `years: ${(config.years ?? []).join(', ')}`,
    '',
    `milestones (${ms.length}):`,
    ...(lines.length ? lines : ['  (none)']),
    '',
    `ranges (${rs.length}):`,
    ...(rs.length ? rs : ['  (none)']),
  ].join('\n')
}

const [cmd, ...rest] = process.argv.slice(2)
// Notes and chat apps turn -- into a dash, so those count too.
const isFlag = (a) => /^[-–—]/.test(a)
const flags = rest.filter(isFlag)
const args = rest.filter((a) => !isFlag(a))

// A misspelt --private would publish the label it was meant to hide, so
// anything that isn't understood stops here, a stray word included.
const unknown = [
  ...flags.filter((f) => f !== '--private' || cmd !== 'add'),
  ...args.slice({ add: 3, rm: 1, range: 3 }[cmd] ?? 0),
]
if (unknown.length) die(`didn't understand ${unknown.join(' ')}, so nothing was changed.`)

switch (cmd) {
  case 'list': {
    console.log(fmt(read()))
    break
  }

  case 'add': {
    const [date, label, emoji] = args
    if (!date || !label) {
      console.error('usage: events.mjs add <YYYY-MM-DD> <label> [emoji] [--private]')
      process.exit(1)
    }
    const config = read()
    config.milestones ??= []
    const entry = { date, label, ...(emoji ? { emoji } : {}) }
    if (flags.includes('--private')) {
      entry.private = true
      entry.publicLabel = 'Countdown'
    }
    const at = config.milestones.findIndex((m) => m.date === date && m.label === label)
    if (at >= 0) config.milestones[at] = entry
    else config.milestones.push(entry)
    write(config)
    console.log(`${at >= 0 ? 'updated' : 'added'}: ${date} ${label}\n`)
    console.log(fmt(config))
    break
  }

  case 'rm': {
    const [needle] = args
    // A milestone may have no label, and an empty needle would match them all.
    if (!needle) {
      console.error('usage: events.mjs rm <label or date>')
      process.exit(1)
    }
    const config = read()
    const before = (config.milestones ?? []).length
    config.milestones = (config.milestones ?? []).filter(
      (m) => m.label !== needle && m.date !== needle
    )
    if (config.milestones.length === before) {
      console.error(`nothing matched "${needle}"`)
      process.exit(1)
    }
    write(config)
    console.log(`removed ${before - config.milestones.length}\n`)
    console.log(fmt(config))
    break
  }

  case 'range': {
    const [start, end, color] = args
    if (!start || !end) {
      console.error('usage: events.mjs range <start> <end> [#RRGGBB]')
      process.exit(1)
    }
    const config = read()
    config.ranges ??= []
    config.ranges.push({ start, end, color: color ?? '#3D7EFF' })
    write(config)
    console.log(fmt(config))
    break
  }

  case 'pull': {
    const config = read()
    writeFileSync(LOCAL, JSON.stringify(config, null, 2) + '\n')
    console.log(`wrote config.json\n`)
    console.log(fmt(config))
    break
  }

  case 'push': {
    write(JSON.parse(readFileSync(LOCAL, 'utf8')))
    console.log(`pushed config.json to ${VAR}`)
    break
  }

  case 'deploy': {
    gh(['workflow', 'run', 'deploy.yml', '--repo', repo()])
    console.log('workflow triggered')
    break
  }

  default:
    console.error(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 13).join('\n'))
    process.exit(1)
}
