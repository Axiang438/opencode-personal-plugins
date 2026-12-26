// Run with Node 22.18+ (native TypeScript support). No real terminal settings are accessed.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parse } from 'jsonc-parser'
import { profileId, saveWindows } from '../plugins/opencode-wallpaper/windows.ts'

const dir = await mkdtemp(join(tmpdir(), 'wallpaper-'))
const file = join(dir, 'settings.json')
const id = profileId('{0CAA0DAD-35BE-5F56-A8FF-AFCEEEAA6101}')
const source = `\uFEFF{
  // keep this comment
  "profiles": { "defaults": { "backgroundImageOpacity": 0.5 }, "list": [
    { "name": "PowerShell", "guid": "{61c54bbd-c2c6-5271-96e7-009a87ff44bf}" },
    { "name": "CMD", "guid": "{${id}}", "backgroundImage": "old.jpg", "backgroundImageOpacity": 0, },
  ] }
}`
const read = () => readFile(file, 'utf8')
const off = { enabled: false, previous: '', darkness: 72, image: '' }
const on = { ...off, enabled: true, image: 'C:\\My Pictures\\山.png' }
const yes = async () => true
const persist = async () => {}
try {
  await writeFile(file, source)
  assert.equal(await saveWindows(file, id, off, on, async () => false, persist), false)
  assert.deepEqual(await readdir(dir), ['settings.json'])
  await assert.rejects(saveWindows(file, '', off, on, yes, persist), /WT_PROFILE_ID/)
  await saveWindows(file, id, off, on, yes, persist)
  const backup = (await readdir(dir)).find(f => f.includes('.bak.'))
  assert.equal(await readFile(join(dir, backup), 'utf8'), source)
  const enabled = await read()
  assert.ok(enabled.startsWith('\uFEFF') && enabled.includes('// keep this comment'))
  const expected = parse(source.slice(1), [], {allowTrailingComma: true})
  const actual = parse(enabled.slice(1), [], {allowTrailingComma: true})
  assert.deepEqual(actual.profiles.defaults, expected.profiles.defaults)
  assert.deepEqual(actual.profiles.list[0], expected.profiles.list[0])
  assert.equal(actual.profiles.list[1].backgroundImage, on.image)
  assert.equal(actual.profiles.list[1].backgroundImageOpacity, 0.28)
  const changed = { ...on, darkness: 100, image: 'D:\\new.png' }
  await saveWindows(file, id, on, changed, yes, persist)
  await saveWindows(file, id, changed, off, yes, persist)
  assert.deepEqual(parse((await read()).slice(1), [], {allowTrailingComma: true}), expected)
  await writeFile(file, source)
  await assert.rejects(saveWindows(file, id, off, on, yes, async () => { throw Error('storage') }), /storage/)
  assert.equal(await read(), source)
  await assert.rejects(saveWindows(file, id, on, off, yes, persist), /外部修改/)
  await assert.rejects(saveWindows(file, id, off, on, async () => { await writeFile(file, source + ' '); return true }, persist), /已变化/)
  assert.equal(await read(), source + ' ')
  console.log('Windows Terminal wallpaper settings checks passed')
} finally { await rm(dir, { recursive: true, force: true }) }
