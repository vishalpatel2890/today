import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Where the sign-in and the running timer are kept, outside the repository */
export const defaultDataDir = (): string =>
  process.env.TODAY_MCP_DIR || join(homedir(), '.config', 'today-mcp')

/** Small private files (readable by this user only) in one directory */
export const createFileStore = (dir: string) => {
  const pathOf = (name: string) => join(dir, name)

  const read = (name: string): string | null => {
    try {
      return readFileSync(pathOf(name), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  /** Written in full or not at all, since several MCP clients can run at once */
  const write = (name: string, content: string): void => {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const temporary = pathOf(`${name}.${process.pid}.tmp`)
    writeFileSync(temporary, content, { mode: 0o600 })
    renameSync(temporary, pathOf(name))
  }

  /** Returns false if the file already exists */
  const create = (name: string, content: string): boolean => {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    try {
      writeFileSync(pathOf(name), content, { mode: 0o600, flag: 'wx' })
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw error
    }
  }

  const remove = (name: string): void => rmSync(pathOf(name), { force: true })

  return { read, write, create, remove }
}

export type FileStore = ReturnType<typeof createFileStore>
