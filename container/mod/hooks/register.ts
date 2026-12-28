import type { EngineInterface, Register } from 'claude-code'

// The container version of the mod in direct/. This session is in a container
// that cannot open a terminal tab, so the mod leaves a request in a folder shared
// with the host. There the claude-fork-tab.path user unit starts
// ~/.claude-fork-tab/open-tab.py, which opens the tab and answers.
//
// CLAUDE_FORK_TAB_HOME, set by install.sh, is where the container sees the
// host's home folder.
const WAIT_MS = 6_000
const POLL_MS = 200

type Answer = { ok: boolean; error?: string }

/**
 * The host terminal: TERM_PROGRAM where the launcher passes it on, else a
 * telemetry attribute that carries its value. Anything but Warp and VS Code is
 * taken for Ptyxis, which sets no TERM_PROGRAM.
 */
const hostTerminal = async ($: EngineInterface): Promise<'Warp' | 'Ptyxis' | undefined> => {
  const attributes = (await $.env.get('OTEL_RESOURCE_ATTRIBUTES')) ?? ''
  const name =
    (await $.env.get('TERM_PROGRAM')) || /=(WarpTerminal|vscode)(?:,|$)/.exec(attributes)?.[1]
  if (name === 'WarpTerminal') return 'Warp'
  return name === 'vscode' ? undefined : 'Ptyxis'
}

const openTab = async ($: EngineInterface, request: { id: string } & Record<string, unknown>) => {
  const home = await $.env.get('CLAUDE_FORK_TAB_HOME')
  if (!home) throw new Error('CLAUDE_FORK_TAB_HOME is not set; run install.sh again')
  const bridge = `${home}/.claude-fork-tab`
  const name = `${request.id}_${await $.clock.now()}.json`
  const queued = `${bridge}/queue/${name}`
  const answered = `${bridge}/results/${name}`
  await $.fs.write(queued, JSON.stringify(request))

  for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
    await $.clock.sleep(POLL_MS)
    if (!(await $.fs.exists(answered))) continue
    const answer = JSON.parse(await $.fs.read(answered)) as Answer
    await $.fs.remove(answered).catch(() => undefined)
    if (!answer.ok) throw new Error(answer.error || 'the host could not open it')
    return
  }
  // Withdrawn, so that a helper started later does not open a stale tab.
  await $.fs.remove(queued).catch(() => undefined)
  throw new Error('no answer from claude-fork-tab.path on the host')
}

export const register: Register = on => {
  on('command.run', { command: 'fork' }, async ($, e, next) => {
    const args = e.args.trim()
    const background = /^--bg(?:\s+|$)/.exec(args)
    if (background) return next({ ...e, args: args.slice(background[0].length) })

    const terminal = await hostTerminal($)
    // Nothing is saved to resume before the first prompt.
    if (!terminal || (await $.session.turns()) === 0) return next(e)

    try {
      await openTab($, {
        id: await $.session.id(),
        root: await $.session.root(),
        mode: (await $.state.get({ plugin: 'engine', key: 'mode' }).catch(() => undefined))?.value,
        prompt: args,
        terminal,
      })
    } catch (error) {
      $.ui.toast(`No ${terminal} tab (${error instanceof Error ? error.message : error}); forking in the background`)
      return next(e)
    }
    return { text: `Forked into a new ${terminal} tab.`, isTextDisplayOnly: true }
  })
}
