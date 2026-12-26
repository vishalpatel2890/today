import { describe, expect, it } from 'vitest'
import type { NoteItem, TaskNotes } from '../types'
import { hasNotes, notesFromMarkdown, notesToMarkdown, setChecked, summarizeNotes, unwrapBareLinks } from './notes'

const legacy = (...items: Omit<NoteItem, 'id'>[]): TaskNotes => ({
  items: items.map((item, i) => ({ ...item, id: String(i) })),
  updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('notes', () => {
  it('converts notes saved before Markdown', () => {
    const notes = legacy(
      { type: 'text', value: 'Intro' },
      { type: 'checklist', value: 'a', checked: true },
      { type: 'checklist', value: 'b', checked: false },
      { type: 'bullet', value: '[ ] typed with a dash' },
      { type: 'link', value: 'https://a.com', label: 'A' },
      { type: 'link', value: 'https://b.com', label: 'B' },
      { type: 'text', value: 'After' }
    )
    expect(notesToMarkdown(notes)).toBe(
      'Intro\n\n- [x] a\n- [ ] b\n\n- [ ] typed with a dash\n\nhttps://a.com\n\nhttps://b.com\n\nAfter'
    )
  })

  it('normalizes loose syntax, but not inside code', () => {
    const notes = { ...legacy(), markdown: '[ ] a\n[x] b\n• c\n![pic](https://a.b/i.png)\n```\n[ ] code\n```\n[] d' }
    expect(notesToMarkdown(notes)).toBe(
      '- [ ] a\n- [x] b\n- c\n[pic](https://a.b/i.png)\n```\n[ ] code\n```\n- [ ] d'
    )
  })

  it('keeps a readable copy for app versions without Markdown', () => {
    const notes = notesFromMarkdown('# Title\n\n- [x] **done**\n- bullet\n\nhttps://www.a.com/x')!
    expect(notes.items.map(({ type, value, checked, label }) => ({ type, value, checked, label }))).toEqual([
      { type: 'text', value: '# Title' },
      { type: 'checklist', value: 'done', checked: true },
      { type: 'bullet', value: 'bullet' },
      { type: 'link', value: 'https://www.a.com/x', label: 'a.com' },
    ])
  })

  it('survives a URL that cannot be parsed', () => {
    expect(notesFromMarkdown('https://[')?.items).toHaveLength(1)
  })

  it('summarizes the checklist and first text', () => {
    const notes = notesFromMarkdown(
      '---\n- [x] one\n  - [ ] see [docs](https://a.b)\n- [ ] \n```\n- [ ] code\n```\n## The **big** snake\\_case_plan &amp; more'
    )!
    expect(summarizeNotes(notes)).toEqual({
      checklist: [
        { line: 1, text: 'one', checked: true },
        { line: 2, text: 'see docs', checked: false },
      ],
      preview: 'The big snake_case_plan & more',
    })
  })

  it('ticks only the given entry', () => {
    const notes = notesFromMarkdown('- [ ] a\n- [ ] costs $1\n')!
    expect(setChecked(notes, 1, true)?.markdown).toBe('- [ ] a\n- [x] costs $1\n')
  })

  it('stores bare links as plain addresses', () => {
    expect(unwrapBareLinks('see [https://a.b/c\\_d](https://a.b/c_d) and [docs](https://a.b)')).toBe(
      'see https://a.b/c_d and [docs](https://a.b)'
    )
  })

  it('tells empty notes apart', () => {
    expect(notesFromMarkdown(' \n')).toBeNull()
    expect(hasNotes(null)).toBe(false)
    expect(hasNotes(legacy())).toBe(false)
    expect(hasNotes({ markdown: 'x' } as TaskNotes)).toBe(true)
  })
})
