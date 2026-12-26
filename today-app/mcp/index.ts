import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createTodayClient, requireUser, sendCode, signOut, verifyCode, type TodayClient } from './account'
import { createFileStore, defaultDataDir } from './files'
import { createServer } from './server'

/** Use the app's own .env files. Variables that are already set win, then .env.local. */
const loadEnv = () => {
  for (const name of ['.env.local', '.env']) {
    const path = fileURLToPath(new URL(`../${name}`, import.meta.url))
    if (existsSync(path)) process.loadEnvFile(path)
  }
}

const login = async (supabase: TodayClient) => {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const email = (await prompt.question('Email of your Today account: ')).trim()
    await sendCode(supabase, email)
    const code = (await prompt.question('Code from the email: ')).trim()
    await verifyCode(supabase, email, code)
    console.log(`Signed in as ${(await requireUser(supabase)).email}.`)
  } finally {
    prompt.close()
  }
}

const main = async () => {
  loadEnv()
  const { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anonKey } = process.env
  if (!url || !anonKey) {
    throw new Error('VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be set, e.g. in today-app/.env')
  }

  const files = createFileStore(defaultDataDir())
  const supabase = createTodayClient(url, anonKey, files)

  const command = process.argv[2]
  if (command === 'login') {
    await login(supabase)
  } else if (command === 'logout') {
    await signOut(supabase)
    console.log('Signed out.')
  } else if (command) {
    throw new Error(`Unknown command "${command}". Use "login", "logout", or nothing to run the server.`)
  } else {
    // From here on stdout belongs to the protocol
    await createServer(supabase, files).connect(new StdioServerTransport())
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
