import { InputRule } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'

/** Everything notes and AI context can contain */
export const baseExtensions = [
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
]
