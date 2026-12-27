# Today

A to-do app with time tracking: React + Vite (web/PWA) and Electron, synced through Supabase.

## MCP server

A remote [MCP](https://modelcontextprotocol.io) server that lets Claude and other MCP clients manage
your tasks, notes, categories and time entries, from any device. It is part of the Cloudflare Pages
deployment, at `/mcp` on the app's address: https://today-productivity.pages.dev/mcp

`npm run build` puts it in `dist/_worker.js`. Supabase Auth is the OAuth server: clients send you to
`/oauth/consent` in the app, and then act with your own access, under the same row-level security as
the app. The server stores no credentials.

### One-time setup in Supabase

1. **SQL Editor**: run the files in `supabase/migrations` in order. They create the tables for the
   running timer and AI context, and the lookup of the connected app's name.
2. **Authentication > URL Configuration**: the Site URL must be the app's address, without a slash at
   the end.
3. **Authentication > OAuth Server**: turn it on, set the authorization path to `/oauth/consent`, and
   allow dynamic client registration, which is how Claude introduces itself.

Your account also needs an email linked in the app (the sync icon in the header).

### Connecting

- **claude.ai, desktop and mobile**: add a custom connector with the `/mcp` address in the connector
  settings on claude.ai or in the desktop app. It then works on your phone too.
- **Claude Code**: `claude mcp add --transport http --scope user today https://today-productivity.pages.dev/mcp`,
  then `/mcp` to sign in.

Dynamic registration lets any app ask for access, so only press Allow if you just started connecting
one. An app you allow can read and change everything in your account.

### Tools

| Area | Tools |
| --- | --- |
| Tasks | `list_tasks` `get_task` `add_task` `update_task` `complete_task` `restore_task` `delete_task` `reorder_task` |
| Notes | `add_checklist_items` `check_item` |
| AI context | `set_task_context` |
| Categories | `list_categories` `add_category` |
| Timer | `get_timer` `start_timer` `stop_timer` |
| Time entries | `list_time_entries` `add_time_entry` `update_time_entry` `delete_time_entry` `get_time_insights` |
| Account | `get_account` |

### Notes and AI context

Notes are the user's own. Tools can only add unticked items at the end, or tick an item, and start over
if the notes changed in the meantime. What an AI tool writes itself goes in the task's context, one
entry per tool, labelled with the name the tool registered with.

### Limits

- The running timer is shared between devices and the MCP server. If two were started while a device was
  offline, the earlier one is kept.
- The desktop app's activity log never leaves that device, so it isn't available.
- "Today" follows the time zone of the device that last opened the app while signed in.

### Trying it locally

`npm run build && npx wrangler pages dev dist` serves the app and the MCP server together.

---

# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
