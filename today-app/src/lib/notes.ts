import type { TaskNotes } from '../types'

/**
 * Convert stored notes back to the text they are edited as
 */
export function notesToText(notes: TaskNotes): string {
  return notes.items.map(item => {
    switch (item.type) {
      case 'bullet':
        return `- ${item.value}`
      case 'checklist':
        return `[${item.checked ? 'x' : ' '}] ${item.value}`
      default:
        return item.value
    }
  }).join('\n')
}

/**
 * Parse note input text into structured NoteItem array
 */
export function parseNoteInput(text: string): TaskNotes {
  const lines = text.split('\n')
  const items = lines
    .map(line => {
      const id = crypto.randomUUID()

      // Checklist: [ ] or [x]
      const checklistMatch = line.match(/^\[([x ])\]\s*(.*)$/i)
      if (checklistMatch) {
        const checked = checklistMatch[1].toLowerCase() === 'x'
        return {
          id,
          type: 'checklist' as const,
          value: checklistMatch[2],
          checked
        }
      }

      // Bullet: - or •
      const bulletMatch = line.match(/^[-•]\s+(.*)$/)
      if (bulletMatch) {
        return {
          id,
          type: 'bullet' as const,
          value: bulletMatch[1]
        }
      }

      // URL detection - full line is a URL
      const urlMatch = line.trim().match(/^https?:\/\/[^\s]+$/)
      if (urlMatch) {
        return {
          id,
          type: 'link' as const,
          value: line.trim(),
          label: extractWebsiteName(line.trim())
        }
      }

      // Plain text
      return {
        id,
        type: 'text' as const,
        value: line
      }
    })
    .filter(item => item.value.trim() !== '')

  return {
    items,
    updatedAt: new Date().toISOString()
  }
}

/**
 * Extract website name from URL for link chips
 */
function extractWebsiteName(url: string): string {
  try {
    const parsed = new URL(url)
    let hostname = parsed.hostname

    // Remove www. prefix
    hostname = hostname.replace(/^www\./, '')

    // Get first part of domain
    const parts = hostname.split('.')
    const name = parts[0]

    // Capitalize first letter
    return name.charAt(0).toUpperCase() + name.slice(1)
  } catch {
    return url
  }
}
