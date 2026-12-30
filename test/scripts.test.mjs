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

// A gh that answers from `replies`, keyed by the last part of the API path, and
// records what it's asked to store.
function withGh(t, replies) {
  const dir = sandbox(t)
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
} else fs.appendFileSync(${JSON.stringify(join(dir, 'stored'))}, args.slice(0, 3).join(' ') + ' ' + fs.readFileSync(0, 'utf8') + '\\n')
`
  )
  chmodSync(gh, 0o755)
  const run = (...args) =>
    spawnSync(process.execPath, [join(dir, 'scripts', 'events.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: join(dir, 'bin') + delimiter + process.env.PATH },
    })
  const stored = () => (existsSync(join(dir, 'stored')) ? readFileSync(join(dir, 'stored'), 'utf8') : '')
  return { run, stored }
}

const NOT_FOUND = { error: 'gh: Not Found (HTTP 404)' }
const base64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64')

test('an edit keeps what the calendar already has', (t) => {
  const gh = withGh(t, { variables: { value: base64({ milestones: [{ date: '2027-01-02', label: 'Mine' }] }) } })
  assert.equal(gh.run('add', '2027-02-03', 'New').status, 0)
  const [variable, secret] = gh.stored().trim().split('\n').map((line) => line.split(' ').pop())
  assert.equal(variable, secret)
  const labels = JSON.parse(Buffer.from(variable, 'base64')).milestones.map((m) => m.label)
  assert.deepEqual(labels, ['Mine', 'New'])
})

test('a calendar that was never set starts from the example', (t) => {
  const gh = withGh(t, { variables: NOT_FOUND, secrets: NOT_FOUND })
  assert.equal(gh.run('add', '2027-02-03', 'New').status, 0)
  assert.match(gh.stored(), /^variable set ANNUM_CONFIG/)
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

function repo(t) {
  const dir = sandbox(t)
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  git('init', '-q')
  git('config', 'user.name', 'test')
  git('config', 'user.email', 'test')
  const write = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value))
  const guard = () => spawnSync(process.execPath, ['scripts/guard.mjs'], { cwd: dir, encoding: 'utf8' }).status
  return { git, write, guard }
}

const personal = { milestones: [{ date: '2027-01-02', label: 'Mine' }] }

test('the guard passes the example and nothing personal', (t) => {
  const { git, guard } = repo(t)
  git('add', 'config.example.json', 'scripts')
  assert.equal(guard(), 0)
})

test('the guard refuses a personal config under any name', (t) => {
  const { git, write, guard } = repo(t)
  write('émoji.json', personal)
  git('add', '.')
  assert.equal(guard(), 1)
})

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
