import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildLayouts, readAccountEmail } from '../lib/accounts.js'
import { readAccountOAuthCredential } from '../lib/cloudcode.js'
import { GO_KEYRING_BASE64_PREFIX, readStoredCredentialRaw } from '../lib/credential.js'

function makeLayout(system) {
  const root = mkdtempSync(join(tmpdir(), 'agy-wincred-'))
  const homeDir = join(root, 'home')
  const appDir = join(root, 'app')
  mkdirSync(homeDir, { recursive: true })
  mkdirSync(appDir, { recursive: true })
  return { system, homeDir, appDir }
}

test('readStoredCredentialRaw reads Windows Credential Manager for system accounts (UTF-8 JSON)', async () => {
  const layout = makeLayout(true)
  const payload = JSON.stringify({
    token: { access_token: 'tok-win-1', refresh_token: 'ref-win-1', expiry: '2027-01-01T00:00:00Z' },
    id_token_email: 'winuser@example.com',
  })
  const calls = []
  const run = async (argv) => {
    calls.push(argv)
    return { code: 0, stdout: Buffer.from(payload, 'utf8').toString('base64') + '\n', stderr: '' }
  }
  const raw = await readStoredCredentialRaw(layout, run, 'win32')
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'powershell.exe')
  assert.equal(raw, payload)
})

test('readStoredCredentialRaw decodes UTF-16LE and go-keyring-base64 blobs from Windows Credential Manager', async () => {
  const layout = makeLayout(true)
  const inner = JSON.stringify({ token: { access_token: 'tok-u16' }, id_token_email: 'u16@example.com' })
  const wrapped = GO_KEYRING_BASE64_PREFIX + Buffer.from(inner, 'utf8').toString('base64')
  const utf16Bytes = Buffer.from(wrapped, 'utf16le')
  const raw = await readStoredCredentialRaw(
    layout,
    async () => ({ code: 0, stdout: utf16Bytes.toString('base64'), stderr: '' }),
    'win32',
  )
  assert.equal(raw, wrapped)
})

test('readStoredCredentialRaw falls back to token file when Windows Credential Manager misses or is rejected', async () => {
  const layout = makeLayout(true)
  const filePayload = JSON.stringify({ token: { access_token: 'from-file' }, id_token_email: 'file@example.com' })
  writeFileSync(join(layout.appDir, 'antigravity-oauth-token'), filePayload)
  const rawOnMiss = await readStoredCredentialRaw(
    layout,
    async () => ({ code: 1, stdout: '', stderr: '' }),
    'win32',
  )
  assert.equal(rawOnMiss, filePayload)
  const rejected = Buffer.from('{}', 'utf8').toString('base64')
  const rawOnReject = await readStoredCredentialRaw(
    layout,
    async () => ({ code: 0, stdout: rejected, stderr: '' }),
    'win32',
    (blob) => blob.includes('from-file'),
  )
  assert.equal(rawOnReject, filePayload)
})

test('readStoredCredentialRaw never queries Windows Credential Manager for sandboxed non-system accounts', async () => {
  const layout = makeLayout(false)
  const calls = []
  const raw = await readStoredCredentialRaw(
    layout,
    async (argv) => {
      calls.push(argv)
      return { code: 0, stdout: Buffer.from('{"id_token_email":"leak@example.com"}', 'utf8').toString('base64'), stderr: '' }
    },
    'win32',
  )
  assert.equal(calls.length, 0, 'non-system account must not read global Windows Credential Manager')
  assert.equal(raw, undefined)
})

test('readAccountEmail and readAccountOAuthCredential work end-to-end on win32 system accounts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-wincred-e2e-'))
  const [sysLayout] = buildLayouts({
    home: join(root, 'base'),
    accounts: [{ id: 'default', displayName: '', home: '', enabled: true, env: {}, contextWindow: 0, system: true, visibleModels: [], priority: 1, weight: 1 }],
  })
  const payload = JSON.stringify({
    token: { access_token: 'acc-tok', refresh_token: 'ref-tok', expiry: '2027-06-01T00:00:00Z' },
    id_token_email: 'e2e@example.com',
  })
  const run = async () => ({ code: 0, stdout: Buffer.from(payload, 'utf8').toString('base64'), stderr: '' })
  const email = await readAccountEmail(sysLayout, run, 'win32')
  const cred = await readAccountOAuthCredential(sysLayout, run, 'win32')
  assert.equal(email, 'e2e@example.com')
  assert.equal(cred?.accessToken, 'acc-tok')
  assert.equal(cred?.refreshToken, 'ref-tok')
  assert.equal(cred?.email, 'e2e@example.com')
})
