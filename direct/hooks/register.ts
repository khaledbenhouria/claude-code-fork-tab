import type { EngineInterface, Register } from 'claude-code'

// Runs in the new Ptyxis tab, its arguments claude's own. The shell afterwards
// keeps the tab open once Claude exits. Interactive, so .bashrc sets the PATH.
const LAUNCH = 'claude "$@"; exec "${SHELL:-bash}"'

const CONFIG_PREFIX = 'claude_fork_'
const CONFIG_LIFETIME_MS = 20_000

type Fork = { id: string; root: string; mode: string | undefined; prompt: string }

/**
 * One shell word on one line, for the command Warp types into its shell. Braces
 * are spelled as escapes, since Warp fills in `{{name}}` in a tab config.
 */
const shellWord = (text: string): string => {
  const escaped = text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
  return `$'${escaped.replaceAll('\r', '').replaceAll('\n', '\\n').replaceAll('\t', '\\t').replaceAll('{', '\\x7b')}'`
}

/** claude's arguments up to the prompt; none holds a character a shell reads. */
const claudeArgs = ({ id, mode }: Fork): string[] => {
  const args = ['--resume', id, '--fork-session']
  // The command line's name for the mode the engine calls `default`.
  if (mode && /^\w+$/.test(mode))
    args.push('--permission-mode', mode === 'default' ? 'manual' : mode)
  return args
}

/** A TOML basic string; JSON's escapes are a subset of TOML's. */
const toml = (text: string): string => JSON.stringify(text)

const run = async ($: EngineInterface, argv: readonly string[]) => {
  const { exitCode, stderr } = await $.process.run(argv, { timeoutMs: 10_000 })
  if (exitCode !== 0) throw new Error(stderr.trim() || `${argv[0]} exited ${exitCode}`)
}

const openPtyxis = ($: EngineInterface, fork: Fork) =>
  run($, [
    'ptyxis', '--tab', '-d', fork.root, '--',
    'bash', '-ic', LAUNCH, 'claude-fork',
    ...claudeArgs(fork),
    ...(fork.prompt ? ['--', fork.prompt] : []),
  ])

const openWarp = async ($: EngineInterface, fork: Fork) => {
  if (fork.root.includes('{{')) throw new Error('Warp cannot open a folder named with {{')

  const data =
    (await $.env.get('XDG_DATA_HOME')) || `${await $.env.get('HOME')}/.local/share`
  const folder = `${data}/warp-terminal/tab_configs`

  // Left behind only if a session closed before its own cleanup ran.
  const now = Date.now()
  for (const entry of await $.fs.list(folder).catch(() => [])) {
    if (entry.name.startsWith(CONFIG_PREFIX) && now - entry.mtimeMs > CONFIG_LIFETIME_MS)
      await $.fs.remove(`${folder}/${entry.name}`).catch(() => undefined)
  }

  const name = `${CONFIG_PREFIX}${fork.id.slice(0, 8)}_${now}`
  const file = `${folder}/${name}.toml`
  const command =
    ['claude', ...claudeArgs(fork)].join(' ') +
    (fork.prompt ? ` -- ${shellWord(fork.prompt)}` : '')

  await $.fs.write(
    file,
    [
      'name = "Claude fork"',
      '',
      '[[panes]]',
      'id = "main"',
      'type = "terminal"',
      `directory = ${toml(fork.root)}`,
      `commands = [${toml(command)}]`,
      '',
    ].join('\n'),
  )
  $.clock.after(CONFIG_LIFETIME_MS, () => $.fs.remove(file).catch(() => undefined))
  await run($, ['xdg-open', `warp://tab_config/${name}`])
}

export const register: Register = on => {
  on('command.run', { command: 'fork' }, async ($, e, next) => {
    const args = e.args.trim()
    const background = /^--bg(?:\s+|$)/.exec(args)
    if (background) return next({ ...e, args: args.slice(background[0].length) })

    // Ptyxis sets no TERM_PROGRAM; a terminal started from its shell (Warp, VS
    // Code) sets its own and inherits PTYXIS_VERSION.
    const program = await $.env.get('TERM_PROGRAM')
    const terminal =
      program === 'WarpTerminal'
        ? 'Warp'
        : !program && (await $.env.get('PTYXIS_VERSION'))
          ? 'Ptyxis'
          : undefined

    // Nothing is saved to resume before the first prompt.
    if (!terminal || (await $.session.turns()) === 0) return next(e)

    try {
      const fork = {
        id: await $.session.id(),
        root: await $.session.root(),
        mode: (await $.state.get({ plugin: 'engine', key: 'mode' }).catch(() => undefined))?.value,
        prompt: args,
      }
      if (terminal === 'Warp') await openWarp($, fork)
      else await openPtyxis($, fork)
    } catch (error) {
      $.ui.toast(`No ${terminal} tab (${error instanceof Error ? error.message : error}); forking in the background`)
      return next(e)
    }
    return { text: `Forked into a new ${terminal} tab.`, isTextDisplayOnly: true }
  })
}
