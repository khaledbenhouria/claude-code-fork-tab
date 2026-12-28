import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const ID = '11111111-2222-3333-4444-555555555555'

const typed = (args: string) => ({
  command: 'fork',
  args,
  origin: { kind: 'composer' } as const,
  presentation: { isFullscreen: false, columns: 80 },
})

const world = (on: On, env: Record<string, string>, { turns = 2, exitCode = 0, mode = 'bypassPermissions' } = {}) => {
  const seen = { argv: [] as string[][], files: [] as string[], removed: [] as string[], core: [] as string[] }
  mock.env(on, { HOME: '/home/me', ...env })
  const clock = mock.clock(on)
  on('session.id', () => ({ value: ID }))
  on('session.root', () => ({ value: '/work/my "app"' }))
  on('session.turns', () => ({ value: turns }))
  on('state.get', () => ({ value: { value: mode, version: 1 } }))
  on('ui.toast', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('fs.write', (_, e) => {
    seen.files.push(e.text)
    return { value: undefined }
  })
  on('fs.remove', (_, e) => {
    seen.removed.push(e.path)
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    seen.argv.push([...e.argv])
    return { value: { exitCode, stdout: '', stderr: exitCode ? 'boom' : '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.run', (_, e) => {
    seen.core.push(e.args)
    return { text: 'built-in' }
  })
  return { seen, clock }
}

test('Ptyxis: opens a tab with the prompt as one argument', async ($, on) => {
  const { seen } = world(on, { PTYXIS_VERSION: '50.1' })
  const { text } = await $.command.run(typed(`it's "two" $HOME`))
  expect(text).toBe('Forked into a new Ptyxis tab.')
  expect(seen.argv[0]?.slice(0, 5)).toEqual(['ptyxis', '--tab', '-d', '/work/my "app"', '--'])
  expect(seen.argv[0]?.slice(-4)).toEqual(['--permission-mode', 'bypassPermissions', '--', `it's "two" $HOME`])
  expect(seen.core).toEqual([])
})

test('Warp wins over an inherited PTYXIS_VERSION, and its config is removed', async ($, on) => {
  const { seen, clock } = world(on, { TERM_PROGRAM: 'WarpTerminal', PTYXIS_VERSION: '50.1' })
  await $.command.run(typed("it's\nhere"))
  expect(seen.argv[0]?.[0]).toBe('xdg-open')
  expect(seen.argv[0]?.[1]).toMatch(/^warp:\/\/tab_config\/claude_fork_11111111_\d+$/)
  expect(seen.files[0]).toContain('directory = "/work/my \\"app\\""')
  expect(seen.files[0]).toContain(JSON.stringify(`claude --resume ${ID} --fork-session --permission-mode bypassPermissions -- $'it\\'s\\nhere'`))
  await clock.advance(20_000)
  expect(seen.removed.length).toBe(1)
})

test('the default mode is passed as manual, and no prompt adds nothing', async ($, on) => {
  const { seen } = world(on, { PTYXIS_VERSION: '50.1' }, { mode: 'default' })
  await $.command.run(typed(''))
  expect(seen.argv[0]?.slice(-5)).toEqual(['--resume', ID, '--fork-session', '--permission-mode', 'manual'])
})

test('falls back to the built-in fork', async ($, on) => {
  const { seen } = world(on, {})
  await $.command.run(typed('go'))
  expect(seen.core).toEqual(['go'])
  expect(seen.argv).toEqual([])
})

test('VS Code started from Ptyxis is not Ptyxis', async ($, on) => {
  const { seen } = world(on, { TERM_PROGRAM: 'vscode', PTYXIS_VERSION: '50.1' })
  await $.command.run(typed('go'))
  expect(seen.core).toEqual(['go'])
  expect(seen.argv).toEqual([])
})

test('Warp: a prompt keeps its double braces out of the template', async ($, on) => {
  const { seen } = world(on, { TERM_PROGRAM: 'WarpTerminal' })
  await $.command.run(typed('why {{user.name}}'))
  expect(seen.files[0]).not.toContain('{{')
  expect(seen.files[0]).toContain(JSON.stringify("$'why \\x7b\\x7buser.name}}'").slice(1, -1))
})

test('--bg runs the built-in fork without the flag', async ($, on) => {
  const { seen } = world(on, { PTYXIS_VERSION: '50.1' })
  await $.command.run(typed('--bg fix it'))
  expect(seen.core).toEqual(['fix it'])
  expect(seen.argv).toEqual([])
})

test('an empty conversation goes to the built-in fork', async ($, on) => {
  const { seen } = world(on, { PTYXIS_VERSION: '50.1' }, { turns: 0 })
  await $.command.run(typed(''))
  expect(seen.core).toEqual([''])
})

test('a tab that fails to open falls back', async ($, on) => {
  const { seen } = world(on, { PTYXIS_VERSION: '50.1' }, { exitCode: 1 })
  await $.command.run(typed('go'))
  expect(seen.core).toEqual(['go'])
})
