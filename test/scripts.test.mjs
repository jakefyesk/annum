// The two scripts where a quiet mistake costs something: events.mjs can
// overwrite the only copy of a calendar, and guard.mjs is what keeps one out of
// a public repo. Both run for real here, against a stand-in gh or a throwaway
// repo.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'annum-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(join(ROOT, 'scripts'), join(dir, 'scripts'), { recursive: true })
  cpSync(join(ROOT, 'config.example.json'), join(dir, 'config.example.json'))
  return dir
}

// A gh that answers from `replies`, keyed by "variables" or "secrets" in the API
// path, and records what it's asked to store.
function withGh(t, replies) {
  const dir = sandbox(t)
  const local = join(dir, 'config.json')
  mkdirSync(join(dir, 'bin'))
  const gh = join(dir, 'bin', 'gh')
  writeFileSync(
    gh,
    `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === 'repo') console.log('someone/annum')
else if (args[0] === 'api') {
  const reply = ${JSON.stringify(replies)}[args[1].split('/').slice(-2)[0]]
  if (reply.error) { console.error(reply.error); process.exit(1) }
  console.log(reply.value)
} else {
  if (args[0] === ${JSON.stringify(replies.failing ?? null)}) process.exit(1)
  fs.appendFileSync(${JSON.stringify(join(dir, 'stored'))}, args.join(' ') + ' ' + fs.readFileSync(0, 'utf8') + '\\n')
}
`
  )
  chmodSync(gh, 0o755)
  const run = (...args) =>
    spawnSync(process.execPath, [join(dir, 'scripts', 'events.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: join(dir, 'bin') + delimiter + process.env.PATH },
    })
  const stored = () => (existsSync(join(dir, 'stored')) ? readFileSync(join(dir, 'stored'), 'utf8') : '')
  return { run, stored, local }
}

const personal = { milestones: [{ date: '2027-01-02', label: 'Mine' }] }
const NOT_FOUND = { error: 'gh: Not Found (HTTP 404)' }
const base64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64')

test('an edit keeps what the calendar already has', (t) => {
  const gh = withGh(t, { variables: { value: base64({ milestones: [{ date: '2027-01-02', label: 'Mine' }] }) } })
  assert.equal(gh.run('add', '2027-02-03', 'New').status, 0)
  const [secret, variable] = gh.stored().trim().split('\n').map((line) => line.split(' ').pop())
  assert.equal(variable, secret)
  const labels = JSON.parse(Buffer.from(variable, 'base64')).milestones.map((m) => m.label)
  assert.deepEqual(labels, ['Mine', 'New'])
})

test('a calendar that was never set starts from the example', (t) => {
  const gh = withGh(t, { variables: NOT_FOUND, secrets: NOT_FOUND })
  assert.equal(gh.run('add', '2027-02-03', 'New').status, 0)
  assert.match(gh.stored(), /^secret set ANNUM_CONFIG --repo someone\/annum /)
  assert.match(gh.stored(), /^variable set ANNUM_CONFIG --repo someone\/annum /m)
})

for (const [why, replies] of Object.entries({
  'the network is down': { variables: { error: 'error connecting to api.github.com' } },
  'gh may not read variables': { variables: { error: 'gh: Resource not accessible (HTTP 403)' } },
  'only the secret is set': { variables: NOT_FOUND, secrets: { value: 'ANNUM_CONFIG' } },
  "the variable isn't a config": { variables: { value: 'bm90IGpzb24=' } },
})) {
  test(`an edit stores nothing when ${why}`, (t) => {
    const gh = withGh(t, replies)
    assert.notEqual(gh.run('add', '2027-02-03', 'New').status, 0)
    assert.equal(gh.stored(), '')
  })
}

const mine = { variables: { value: base64({ milestones: [{ date: '2027-01-02', label: 'Mine' }] }) } }

for (const args of [
  ['add', '2027-02-03', 'Clinic', '--privat'],
  ['add', '2027-02-03', 'Clinic', '🎃', '—private'],
  ['add', '2027-02-03', 'Clinic', '🎃', 'private'],
  ['rm'],
  ['add', '2027-2-3', 'New'],
  ['add', '2027-02-30', 'New'],
  ['range', '2027-02-03', 'soon'],
]) {
  test(`nothing is stored for: ${args.join(' ')}`, (t) => {
    const gh = withGh(t, mine)
    assert.notEqual(gh.run(...args).status, 0)
    assert.equal(gh.stored(), '')
  })
}

test('a config.json that was never pushed is left alone', (t) => {
  const gh = withGh(t, { variables: NOT_FOUND, secrets: NOT_FOUND })
  writeFileSync(gh.local, JSON.stringify(personal))
  for (const args of [['pull'], ['add', '2027-02-03', 'New']]) {
    assert.notEqual(gh.run(...args).status, 0)
    assert.deepEqual(JSON.parse(readFileSync(gh.local, 'utf8')), personal)
  }
  assert.equal(gh.run('push').status, 0)
  assert.equal(gh.stored().trim().split('\n').length, 2)
})

test('push refuses a date the renderer would misread', (t) => {
  const gh = withGh(t, mine)
  writeFileSync(gh.local, JSON.stringify({ milestones: [{ date: '2027-7-4', label: 'Mine' }] }))
  assert.notEqual(gh.run('push').status, 0)
  assert.equal(gh.stored(), '')
})

test('an edit that only reaches the secret can be made again', (t) => {
  const gh = withGh(t, { ...mine, failing: 'variable' })
  assert.notEqual(gh.run('rm', 'Mine').status, 0)
  const built = JSON.parse(Buffer.from(gh.stored().trim().split(' ').pop(), 'base64'))
  assert.deepEqual(built.milestones, [])
})

function repo(t) {
  const dir = sandbox(t)
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  git('init', '-q')
  git('config', 'user.name', 'test')
  git('config', 'user.email', 'test')
  const write = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value))
  const guard = () => spawnSync(process.execPath, ['scripts/guard.mjs'], { cwd: dir, encoding: 'utf8' }).status
  return { dir, git, write, guard }
}

test('the guard passes the example and nothing personal', (t) => {
  const { git, guard } = repo(t)
  git('add', 'config.example.json', 'scripts')
  assert.equal(guard(), 0)
})

for (const [what, name, body] of [
  ['a config under another name', 'émoji.json', JSON.stringify(personal)],
  ['a filled-in copy of the example', 'mine.json', JSON.stringify({ _example: true, ...personal })],
  ['a config that does not parse', 'mine.json', JSON.stringify(personal, null, 2).replace(/\n}$/, ',\n}')],
  ['a packed config', 'notes.txt', `ANNUM_CONFIG=${base64(personal)}`],
  ['a backup of the config', 'config.json.bak', JSON.stringify(personal)],
  ['a wallpaper address', 'notes.md', `https://someone.github.io/annum/w/${'0a'.repeat(16)}/2027-01-02.png`],
]) {
  test(`the guard refuses ${what}`, (t) => {
    const { dir, git, guard } = repo(t)
    writeFileSync(join(dir, name), body)
    git('add', name)
    assert.equal(guard(), 1)
  })
}

test('the guard reads what is staged, not the working copy', (t) => {
  const { git, write, guard } = repo(t)
  write('notes.json', personal)
  git('add', 'notes.json')
  write('notes.json', {})
  assert.equal(guard(), 1)
})

test('the guard refuses a file renamed to config.json', (t) => {
  const { git, write, guard } = repo(t)
  write('notes.json', { padding: 'x'.repeat(200) })
  git('add', '.')
  git('commit', '-qm', 'notes', '--no-verify')
  git('mv', 'notes.json', 'config.json')
  // With nothing else staged the guard checks every file, which would hide this.
  write('other.json', {})
  git('add', 'other.json')
  assert.equal(guard(), 1)
})
