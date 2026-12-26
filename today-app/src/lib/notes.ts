import type { NoteItem, TaskNotes } from '../types'

/**
 * Notes are Markdown, so checklists, links and longer writing can be mixed, and other
 * tools can read and write them. See TaskNotes for how they are stored.
 */

export interface ChecklistEntry {
  /** Line number in the Markdown */
  line: number
  text: string
  checked: boolean
}

const CHECKLIST_LINE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/
const BULLET_LINE = /^\s*[-*+•]\s+(.*)$/
const URL_LINE = /^https?:\/\/\S+$/
const FENCE_LINE = /^\s*(`{3,}|~{3,})/

/** Lines, each marked as being inside a code block or not */
const splitLines = (markdown: string) => {
  let fence: string | null = null
  return markdown.split('\n').map((text, line) => {
    const marker = text.match(FENCE_LINE)?.[1]
    const isCode = fence !== null || marker !== undefined
    if (fence === null) fence = marker ?? null
    else if (marker?.startsWith(fence)) fence = null
    return { text, line, isCode }
  })
}

/** Accept what the editor can't represent: "[ ] item" without a dash, "•", and images */
export const normalizeMarkdown = (markdown: string): string =>
  splitLines(markdown.replace(/\r\n?/g, '\n'))
    .map(({ text, isCode }) =>
      isCode
        ? text
        : text
            .replace(/^(\s*)\[([ xX]?)\]\s+/, (_, indent, mark) => `${indent}- [${mark || ' '}] `)
            .replace(/^(\s*)•\s+/, '$1- ')
            .replace(/!\[([^\]]*)\]\(/g, (_, alt) => `[${alt || 'image'}](`)
    )
    .join('\n')

/** Write links that show their own address, "[url](url)", as just the address */
export const unwrapBareLinks = (markdown: string): string =>
  splitLines(markdown)
    .map(({ text, isCode }) =>
      isCode
        ? text
        : text.replace(/\[(https?:\/\/[^\]\s()]*[\w/])\]\(([^)\s]+)\)/g, (link, label, url) =>
            label.replace(/\\(.)/g, '$1') === url ? url : link
          )
    )
    .join('\n')

const itemsToMarkdown = (items: NoteItem[]): string =>
  items
    .map((item, i) => {
      const value = item.value.trim()
      const line =
        item.type === 'checklist'
          ? `- [${item.checked ? 'x' : ' '}] ${value}`
          : item.type === 'bullet'
            ? `- ${value}`
            : value
      // Without a blank line, text after a list would become part of its last entry
      const isNewBlock = i > 0 && (item.type !== items[i - 1].type || item.type === 'link')
      return isNewBlock ? `\n${line}` : line
    })
    .join('\n')

export const notesToMarkdown = (notes: TaskNotes | null): string =>
  notes ? normalizeMarkdown(notes.markdown ?? itemsToMarkdown(notes.items ?? [])) : ''

/** "https://www.github.com/x" -> "Github" */
const websiteName = (url: string): string => {
  const name = url.replace(/^https?:\/\/(?:www\.)?/i, '').split(/[./:?#]/)[0]
  return name.charAt(0).toUpperCase() + name.slice(1)
}

const markdownToItems = (markdown: string): NoteItem[] =>
  markdown
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => {
      const id = crypto.randomUUID()
      const checklist = line.match(CHECKLIST_LINE)
      if (checklist) {
        return { id, type: 'checklist', value: toPlainText(checklist[4]), checked: checklist[2] !== ' ' }
      }
      const bullet = line.match(BULLET_LINE)
      if (bullet) return { id, type: 'bullet', value: toPlainText(bullet[1]) }

      const value = line.trim()
      if (URL_LINE.test(value)) {
        return { id, type: 'link', value, label: websiteName(value) }
      }
      return { id, type: 'text', value }
    })

export const notesFromMarkdown = (markdown: string): TaskNotes | null =>
  markdown.trim() === ''
    ? null
    : { markdown, items: markdownToItems(markdown), updatedAt: new Date().toISOString() }

export const hasNotes = (notes: TaskNotes | null): boolean =>
  !!(notes?.markdown?.trim() || notes?.items?.length)

/** A line without its Markdown syntax */
const toPlainText = (line: string): string =>
  line
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(?<!\\)(\*\*|__|~~|`)/g, '')
    .replace(/(?<![\\\w*])([*_])(?=\S)(.+?)(?<=[^\s\\])\1(?![\w*])/g, '$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, '$1')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()

/** What a task card shows of its notes */
export const summarizeNotes = (notes: TaskNotes) => {
  const checklist: ChecklistEntry[] = []
  let preview = ''

  for (const { text, line, isCode } of splitLines(notesToMarkdown(notes))) {
    if (isCode) continue
    const match = text.match(CHECKLIST_LINE)
    if (match) {
      const label = toPlainText(match[4])
      if (label) checklist.push({ line, text: label, checked: match[2] !== ' ' })
    } else if (!preview && /[\p{L}\p{N}]/u.test(text)) {
      preview = toPlainText(text)
    }
  }
  return { checklist, preview }
}

/** Tick or untick the checklist entry on the given line */
export const setChecked = (notes: TaskNotes, line: number, checked: boolean): TaskNotes | null => {
  const lines = notesToMarkdown(notes).split('\n')
  lines[line] = lines[line].replace(CHECKLIST_LINE, `$1${checked ? 'x' : ' '}$3$4`)
  return notesFromMarkdown(lines.join('\n'))
}

/** Tick or untick the checklist item with the given id; the ids of all items stay valid */
export const setItemChecked = (notes: TaskNotes, itemId: string, checked: boolean): TaskNotes => {
  const isTarget = (item: NoteItem) => item.id === itemId
  const position = notes.items.filter(item => item.type === 'checklist').findIndex(isTarget)
  let index = -1
  return {
    // Checklist items and checklist lines are in the same order
    ...(notes.markdown !== undefined && {
      markdown: notes.markdown
        .split('\n')
        .map(line =>
          CHECKLIST_LINE.test(line) && ++index === position
            ? line.replace(CHECKLIST_LINE, `$1${checked ? 'x' : ' '}$3$4`)
            : line
        )
        .join('\n'),
    }),
    items: notes.items.map(item => (isTarget(item) ? { ...item, checked } : item)),
    updatedAt: new Date().toISOString(),
  }
}
