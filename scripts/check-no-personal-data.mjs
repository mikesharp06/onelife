#!/usr/bin/env node
// Fails if anything personal is about to be published from this public repo.
// Runs in CI before every deploy, and locally with: npm run check:private (from app/).
// Extra private terms (your name, email, account numbers) can be supplied without publishing them:
//   PRIVATE_TERMS="term one,term two" node scripts/check-no-personal-data.mjs
// In CI they come from the PRIVATE_TERMS repository secret.
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const root = execSync('git rev-parse --show-toplevel').toString().trim()
const files = execSync('git ls-files -co --exclude-standard', { cwd: root }).toString().split('\n').filter(Boolean)

const BAD_PATHS = [/(^|\/)samples\//, /(^|\/)exports\//, /\.onelife\.json$/i, /\.(csv|ofx|qfx|qif)$/i, /(^|\/)\.env$/]
const BAD_CONTENT = [
  { re: /"app"\s*:\s*"onelife"[\s\S]{0,400}"checksum"/, why: 'looks like a OneLife backup file' },
  { re: /access-(sandbox|development|production)-[0-9a-f-]{20,}/, why: 'looks like a Plaid access token' },
  { re: /token_[A-Za-z0-9]{20,}/, why: 'looks like an API token' },
  { re: /-----BEGIN (RSA |EC )?PRIVATE KEY-----/, why: 'contains a private key' },
  { re: /sk-ant-[A-Za-z0-9_-]{20,}/, why: 'looks like an Anthropic API key' },
]
const terms = (process.env.PRIVATE_TERMS ?? '').split(',').map((t) => t.trim().toLowerCase()).filter((t) => t.length >= 3)
const SKIP_CONTENT = [/package-lock\.json$/, /\.(png|jpg|jpeg|gif|woff2?|ico)$/i, /check-no-personal-data\.mjs$/]

const problems = []
for (const f of files) {
  if (BAD_PATHS.some((re) => re.test(f))) problems.push(`${f}: personal-data file type`)
  if (SKIP_CONTENT.some((re) => re.test(f))) continue
  let text
  try {
    text = readFileSync(`${root}/${f}`, 'utf8')
  } catch {
    continue
  }
  for (const { re, why } of BAD_CONTENT) if (re.test(text)) problems.push(`${f}: ${why}`)
  const lower = text.toLowerCase()
  for (const t of terms) if (lower.includes(t)) problems.push(`${f}: contains a private term`)
}

if (problems.length) {
  console.error('Personal data check failed:\n  ' + problems.join('\n  '))
  process.exit(1)
}
console.log(`Personal data check passed (${files.length} files${terms.length ? `, ${terms.length} private terms` : ''}).`)
