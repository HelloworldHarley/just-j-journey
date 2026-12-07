/** 终端着色、致命退出、等待 —— CLI 原先各抄一份，现在只有这一份 */
export const dim = (s: string): string => `\x1b[2m${s}\x1b[0m`
export const red = (s: string): string => `\x1b[31m${s}\x1b[0m`
export const yellow = (s: string): string => `\x1b[33m${s}\x1b[0m`
export const green = (s: string): string => `\x1b[32m${s}\x1b[0m`
export const bold = (s: string): string => `\x1b[1m${s}\x1b[0m`

// 函数声明而非箭头常量：只有这样 TS 才认它「不返回」，`if (!x) die()` 之后 x 才收窄
export function die(msg: string): never {
  console.error(red(msg))
  process.exit(1)
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export interface Args<F extends string, O extends string> {
  flag(name: F): boolean
  opt(name: O): string | undefined
  /** 不以 `--` 开头的参数，按出现顺序 */
  positional: string[]
}

/**
 * 命令行参数，所有 CLI 共用这一份读法：开关（`--public`）、带值的选项（`--base /x/` 与 `--base=/x/` 都认）、其余按位置。
 * 不认识的 `--` 选项直接退出 —— 写法不对的选项被悄悄忽略，跑出来的就是另一件事
 * （`check:built --dir apps/web/dist-public` 曾被忽略：验的是现场新构建的那份，不是要上传的产物）
 */
export function parseArgs<F extends string = never, O extends string = never>(
  spec: { flags?: readonly F[]; options?: readonly O[] },
  argv: readonly string[] = process.argv.slice(2),
): Args<F, O> {
  const flags = new Set<string>()
  const options = new Map<string, string>()
  const positional: string[] = []
  const known = [...(spec.flags ?? []), ...(spec.options ?? [])]
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (!a.startsWith('--')) {
      positional.push(a)
      continue
    }
    const eq = a.indexOf('=')
    const name = eq === -1 ? a : a.slice(0, eq)
    if (eq === -1 && (spec.flags as readonly string[] | undefined)?.includes(name)) {
      flags.add(name)
    } else if ((spec.options as readonly string[] | undefined)?.includes(name)) {
      let value = eq !== -1 ? a.slice(eq + 1) : ''
      const next = argv[i + 1]
      if (eq === -1 && next !== undefined && !next.startsWith('--')) {
        value = next
        i++
      }
      if (!value) die(`${name} 后面要跟一个值（${name} <值> 或 ${name}=<值>）`)
      options.set(name, value)
    } else {
      die(`不认识的选项 ${a}${known.length > 0 ? `（认得的：${known.join(' ')}）` : '（这个命令没有选项）'}`)
    }
  }
  return { flag: (n) => flags.has(n), opt: (n) => options.get(n), positional }
}
