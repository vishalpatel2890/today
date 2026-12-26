# Today

A to-do app with time tracking: React + Vite (web/PWA) and Electron, synced through Supabase.

## MCP server

`mcp/` is a local [MCP](https://modelcontextprotocol.io) server that lets Claude and other MCP
clients manage your tasks, notes, categories and time entries. It works on the same Supabase data
as the app, so changes show up on all your devices.

### Setup

Needs Node 22+, `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `today-app/.env`, and an email
linked to your account in the app (the sync icon in the header).

```sh
cd today-app
npm install
npm run mcp:login   # builds the server, then asks for your email and the code sent to it
```

Then add it to your client:

```sh
# Claude Code
claude mcp add --scope user today -- node "$(pwd)/dist-mcp/index.js"
```

```json
// Claude Desktop: claude_desktop_config.json
{
  "mcpServers": {
    "today": { "command": "node", "args": ["/absolute/path/to/today-app/dist-mcp/index.js"] }
  }
}
```

After changing the code, run `npm run build:mcp` and restart the client. `npm run mcp:logout` signs
out the server without affecting the app.

### Tools

| Area | Tools |
| --- | --- |
| Tasks | `list_tasks` `get_task` `add_task` `update_task` `complete_task` `restore_task` `delete_task` `reorder_task` |
| Notes | `set_notes` `check_item` |
| Categories | `list_categories` `add_category` |
| Timer | `get_timer` `start_timer` `stop_timer` |
| Time entries | `list_time_entries` `add_time_entry` `update_time_entry` `delete_time_entry` `get_time_insights` |
| Account | `get_account` |

### Limits

- A running timer is stored only on the device that started it. The server has its own timer, and
  can't see or stop one started in the app (or the other way round). Saved time entries are shared.
- The desktop app's activity log never leaves that device, so it isn't available.
- "Today" follows the time zone of the computer running the server; set `TZ` to override it.
- The sign-in and the timer are stored in `~/.config/today-mcp`; set `TODAY_MCP_DIR` to change that.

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
