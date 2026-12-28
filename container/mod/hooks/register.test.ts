import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const ID = '11111111-2222-3333-4444-555555555555'

const typed = (args: string) => ({
  command: 'fork',
  args,
  origin: { kind: 'composer' } as const,
  presentation: { isFullscreen: false, columns: 80 },
})

const world = (on: On, env: Record<string, string>, { turns = 2, answer = '{"ok":true}' as string | null } = {}) => {
  const seen = { requests: [] as Record<string, unknown>[], removed: [] as string[], core: [] as string[], toasts: [] as string[] }
  mock.env(on, { CLAUDE_FORK_TAB_HOME: '/mnt/home', ...env })
  const clock = mock.clock(on)
  on('session.id', () => ({ value: ID }))
  on('session.root', () => ({ value: '/mnt/home/work' }))
  on('session.turns', () => ({ value: turns }))
  on('state.get', () => ({ value: { value: 'bypassPermissions', version: 1 } }))
  on('ui.toast', (_, e) => {
    seen.toasts.push(String(e.text))
    return { value: undefined }
  })
  on('fs.write', (_, e) => {
    seen.requests.push(JSON.parse(e.text))
    return { value: undefined }
  })
  on('fs.exists', () => ({ value: answer !== null }))
  on('fs.read', () => ({ value: answer ?? '' }))
  on('fs.remove', (_, e) => {
    seen.removed.push(e.path)
    return { value: undefined }
  })
  on('command.run', (_, e) => {
    seen.core.push(e.args)
    return { text: 'built-in' }
  })
  return { seen, clock }
}

test('Warp: asks the host for a tab and reports it', async ($, on) => {
  const { seen, clock } = world(on, { TERM_PROGRAM: 'WarpTerminal' })
  const run = $.command.run(typed(`it's "two" $HOME`))
  await clock.advance(200)
  expect((await run).text).toBe('Forked into a new Warp tab.')
  expect(seen.requests).toEqual([
    { id: ID, root: '/mnt/home/work', mode: 'bypassPermissions', prompt: `it's "two" $HOME`, terminal: 'Warp' },
  ])
  expect(seen.core).toEqual([])
})

test('a terminal with no name is Ptyxis', async ($, on) => {
  const { clock } = world(on, {})
  const run = $.command.run(typed(''))
  await clock.advance(200)
  expect((await run).text).toBe('Forked into a new Ptyxis tab.')
})

test('a host error falls back to the built-in fork', async ($, on) => {
  const { seen, clock } = world(on, { TERM_PROGRAM: 'WarpTerminal' }, { answer: '{"ok":false,"error":"boom"}' })
  const run = $.command.run(typed('go'))
  await clock.advance(200)
  await run
  expect(seen.core).toEqual(['go'])
  expect(seen.toasts[0]).toContain('boom')
})

test('no answer withdraws the request and falls back', async ($, on) => {
  const { seen, clock } = world(on, { TERM_PROGRAM: 'WarpTerminal' }, { answer: null })
  const run = $.command.run(typed('go'))
  await clock.advance(6_000)
  await run
  expect(seen.core).toEqual(['go'])
  expect(seen.removed[0]).toContain('/queue/')
})

test('VS Code, --bg and an empty conversation use the built-in fork', async ($, on) => {
  const { seen } = world(on, { TERM_PROGRAM: 'vscode' })
  await $.command.run(typed('go'))
  await $.command.run(typed('--bg fix it'))
  expect(seen.core).toEqual(['go', 'fix it'])
  expect(seen.requests).toEqual([])
})

test('nothing is asked before the first prompt', async ($, on) => {
  const { seen } = world(on, { TERM_PROGRAM: 'WarpTerminal' }, { turns: 0 })
  await $.command.run(typed(''))
  expect(seen.core).toEqual([''])
  expect(seen.requests).toEqual([])
})

test('a telemetry attribute names the terminal', async ($, on) => {
  const { clock } = world(on, { OTEL_RESOURCE_ATTRIBUTES: 'host.os=linux,terminal=WarpTerminal,a=b' })
  const run = $.command.run(typed(''))
  await clock.advance(200)
  expect((await run).text).toBe('Forked into a new Warp tab.')
})
