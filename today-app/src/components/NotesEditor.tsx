import { useEffect, useRef } from 'react'
import { InputRule, type Editor } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Bold from 'lucide-react/dist/esm/icons/bold'
import Heading from 'lucide-react/dist/esm/icons/heading'
import List from 'lucide-react/dist/esm/icons/list'
import ListTodo from 'lucide-react/dist/esm/icons/list-todo'
import { normalizeMarkdown, unwrapBareLinks } from '../lib/notes'

interface NotesEditorProps {
  /** Saved Markdown. A change made elsewhere is taken over while the editor is open. */
  value: string
  onChange: (markdown: string) => void
}

const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: { HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' } },
  }),
  TaskList,
  TaskItem.extend({
    addInputRules() {
      return [
        ...(this.parent?.() ?? []),
        // "[ ] " typed after "- " turns that bullet into a checklist entry
        new InputRule({
          find: /^\[([ xX]?)\]\s$/,
          handler: ({ match, chain }) => {
            chain()
              .liftListItem('listItem')
              .wrapInList('taskList')
              .updateAttributes('taskItem', { checked: match[1].toLowerCase() === 'x' })
              // Last, because a list can't be split after a deletion in the same transaction
              .command(({ tr }) => {
                const { $from } = tr.selection
                tr.delete($from.start(), $from.pos)
                return true
              })
              .run()
          },
        }),
      ]
    },
  }).configure({ nested: true }),
  TableKit,
  Markdown,
  Placeholder.configure({ placeholder: 'Write, paste a link, or type [] for a checklist…' }),
]

/** Lists, headings and links, which pasted plain text would otherwise show as raw syntax */
const MARKDOWN_SYNTAX = /^\s*(?:[-*+•]\s|\d+[.)]\s|\[[ xX]?\]\s|#{1,6}\s|>\s|```|\|.*\|)|\[[^\]]+\]\([^)]+\)|\*\*\S/m

/** The content as Markdown, without the empty lines the editor keeps at the end */
const readMarkdown = (editor: Editor): string =>
  editor.getText().trim() === '' ? '' : unwrapBareLinks(editor.getMarkdown().replace(/(?:\n|&nbsp;)+$/, ''))

/**
 * Document editor for notes. Checklists, bullets, headings and links are edited in
 * place; Markdown shortcuts work while typing.
 */
export const NotesEditor = ({ value, onChange }: NotesEditorProps) => {
  /** The Markdown last loaded or reported, to tell outside changes from our own */
  const knownRef = useRef(value)
  const wrapperRef = useRef<HTMLDivElement>(null)

  const editor: Editor = useEditor({
    extensions,
    content: value,
    contentType: 'markdown',
    // On a phone, focusing would cover existing notes with the keyboard
    autofocus: value === '' ? 'end' : false,
    editorProps: {
      attributes: { 'aria-label': 'Notes', role: 'textbox', 'aria-multiline': 'true', class: 'notes-content' },
      handlePaste: (_view, event): boolean => {
        const text = event.clipboardData?.getData('text/plain') ?? ''
        const isFormatted = event.clipboardData?.types.includes('text/html')
        if (isFormatted || !MARKDOWN_SYNTAX.test(text) || editor.isActive('codeBlock')) return false
        return editor.commands.insertContent(normalizeMarkdown(text), {
          contentType: 'markdown',
        })
      },
    },
    onUpdate: ({ editor }) => {
      const markdown = readMarkdown(editor)
      if (markdown === knownRef.current) return
      knownRef.current = markdown
      onChange(markdown)
    },
  })

  useEffect(() => {
    if (value === knownRef.current) return
    knownRef.current = value
    const { from, to } = editor.state.selection
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
    const end = editor.state.doc.content.size
    editor.commands.setTextSelection({ from: Math.min(from, end), to: Math.min(to, end) })
  }, [value, editor])

  // Tick without focusing the text, which would open the keyboard on a phone. The
  // checkboxes belong to Tiptap, so React's change events don't cover them.
  useEffect(() => {
    const wrapper = wrapperRef.current
    const handleChange = (e: Event) => {
      const checkbox = e.target as HTMLInputElement
      const item = checkbox.closest('li')
      if (checkbox.type !== 'checkbox' || !item) return
      e.stopPropagation()
      let pos = -1
      editor.state.doc.descendants((_node, nodePos) => {
        if (editor.view.nodeDOM(nodePos) === item) pos = nodePos
        return pos === -1
      })
      if (pos !== -1) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'checked', checkbox.checked))
    }
    wrapper?.addEventListener('change', handleChange, true)
    return () => wrapper?.removeEventListener('change', handleChange, true)
  }, [editor])

  return (
    <div ref={wrapperRef} className="flex min-h-0 flex-1 flex-col">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" />
    </div>
  )
}

const Toolbar = ({ editor }: { editor: Editor }) => {
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      checklist: editor.isActive('taskList'),
      bullets: editor.isActive('bulletList'),
      heading: editor.isActive('heading'),
      bold: editor.isActive('bold'),
    }),
  })
  const chain = () => editor.chain().focus()

  const buttons = [
    { label: 'Checklist', Icon: ListTodo, isActive: active.checklist, run: () => chain().toggleTaskList().run() },
    { label: 'Bullet list', Icon: List, isActive: active.bullets, run: () => chain().toggleBulletList().run() },
    { label: 'Heading', Icon: Heading, isActive: active.heading, run: () => chain().toggleHeading({ level: 2 }).run() },
    { label: 'Bold', Icon: Bold, isActive: active.bold, run: () => chain().toggleBold().run() },
  ]

  return (
    <div role="toolbar" aria-label="Formatting" className="mb-2 flex gap-1 border-b border-border pb-2">
      {buttons.map(({ label, Icon, isActive, run }) => (
        <button
          key={label}
          type="button"
          // Keep the selection in the text
          onMouseDown={e => e.preventDefault()}
          onClick={run}
          aria-label={label}
          title={label}
          aria-pressed={isActive}
          className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-surface-muted hover:text-foreground ${
            isActive ? 'bg-surface-muted text-foreground' : 'text-muted-foreground'
          }`}
        >
          <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
        </button>
      ))}
    </div>
  )
}
