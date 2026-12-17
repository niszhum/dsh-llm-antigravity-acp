/**
 * Shared storage layer for an account's Antigravity login blob: the one place
 * that knows how `agy` stores credentials (`go-keyring-base64:`-prefixed
 * base64 JSON in the macOS keychain or the Windows Credential Manager, plain
 * JSON in `antigravity-oauth-token`).
 *
 * Both the account pool (which only needs the email) and the Cloud Code client
 * (which needs the whole OAuth credential) decode the same blobs, so the
 * per-platform credential lookup, the timeouts and the file fallback live here
 * only. This module deliberately imports nothing from `accounts.ts` or
 * `cloudcode.ts` so both can depend on it without a cycle.
 * @module dsh-llm-antigravity-acp/credential
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CommandRunner } from './preflight.ts'

/** Prefix `agy` writes in front of the base64 JSON blob stored by `go-keyring`. */
export const GO_KEYRING_BASE64_PREFIX = 'go-keyring-base64:'

/** Credential Manager target `agy` writes its login blob under on Windows. */
export const WINDOWS_CREDENTIAL_TARGET = 'gemini:antigravity'

/**
 * PowerShell that reads one generic credential through advapi32 and prints its
 * bytes as base64. `-EncodedCommand` keeps the C# source out of any shell
 * quoting rules; a missing or empty entry exits with code 3.
 */
const WINDOWS_CREDENTIAL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$src = @'
using System;
using System.Runtime.InteropServices;
public static class DshCredentialReader {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);
  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern void CredFree(IntPtr buffer);
  public static byte[] Read(string target) {
    IntPtr handle;
    if (!CredRead(target, 1, 0, out handle)) return null;
    try {
      var entry = (CREDENTIAL)Marshal.PtrToStructure(handle, typeof(CREDENTIAL));
      var bytes = new byte[entry.CredentialBlobSize];
      if (bytes.Length > 0) Marshal.Copy(entry.CredentialBlob, bytes, 0, bytes.Length);
      return bytes;
    } finally {
      CredFree(handle);
    }
  }
}
'@
Add-Type -TypeDefinition $src
$bytes = [DshCredentialReader]::Read('gemini:antigravity')
if ($null -eq $bytes -or $bytes.Length -eq 0) { exit 3 }
[Convert]::ToBase64String($bytes)
`

/** Encode a script for `powershell.exe -EncodedCommand` (UTF-16LE, base64). */
function encodePowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

/**
 * Decode one Windows Credential Manager blob into its text payload.
 * `agy` writes UTF-8 JSON here and some Go builds write a UTF-16LE blob, so
 * both encodings are accepted; the caller still decides whether the text is a
 * usable credential.
 * @param bytes - raw credential blob.
 * @returns the text payload, or undefined when the blob carries neither shape.
 */
function decodeWindowsCredential(bytes: Buffer): string | undefined {
  // A UTF-16LE blob decodes to NUL-separated text under UTF-8 rather than to
  // replacement characters, so NUL is the signal that selects the wide form.
  const utf8 = bytes.toString('utf8').replace(/^\uFEFF/, '')
  if (utf8.length > 0 && !utf8.includes('\uFFFD') && !utf8.includes('\u0000')) return utf8.trim()
  const utf16 = bytes.toString('utf16le').replace(/^\uFEFF/, '')
  return utf16.length > 0 ? utf16.trim() : undefined
}

/**
 * Read the machine account's login blob out of the Windows Credential Manager.
 * Windows keeps one machine-wide store, so only the machine account may use it;
 * a sandboxed account keeps its own token file and must never read this entry.
 * @param run - helper command runner.
 * @returns the text payload, or undefined when the entry is missing or unreadable.
 */
export async function readWindowsCredentialRaw(run: CommandRunner): Promise<string | undefined> {
  const script = WINDOWS_CREDENTIAL_SCRIPT.replaceAll(
    "Read('gemini:antigravity')",
    `Read(${JSON.stringify(WINDOWS_CREDENTIAL_TARGET)})`,
  )
  const encoded = encodePowerShellCommand(script)
  const result = await run([
    'powershell.exe',
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-EncodedCommand',
    encoded,
  ], 15_000).catch(() => undefined)
  if (result === undefined || result.code !== 0) return undefined
  const payload = result.stdout.trim().split(/\r?\n/).pop() ?? ''
  if (payload.length === 0) return undefined
  const bytes = Buffer.from(payload, 'base64')
  if (bytes.length === 0) return undefined
  return decodeWindowsCredential(bytes)
}

/** Layout fields the credential reader needs; structurally satisfied by `AccountLayout`. */
export interface CredentialLayout {
  /** True when the account reuses this machine's own login (no sandboxed `$HOME`). */
  system: boolean
  /** `$HOME` the keychain lookup is scoped to. */
  homeDir: string
  /** `--app-data-dir` that owns the `antigravity-oauth-token` fallback file. */
  appDir: string
}

/**
 * Unwrap one stored credential blob into its JSON text.
 * Supports `go-keyring-base64:<base64>` (written by `agy` via `go-keyring` in
 * either OS store) and plain JSON token files; JWT payloads stay to the caller.
 * @param raw - token payload from the keychain or oauth-token file.
 * @returns the JSON text, or undefined when the blob is empty or undecodable.
 */
export function decodeStoredCredential(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined
  if (!trimmed.startsWith(GO_KEYRING_BASE64_PREFIX)) return trimmed
  try {
    return Buffer.from(trimmed.slice(GO_KEYRING_BASE64_PREFIX.length).trim(), 'base64').toString('utf8')
  } catch {
    return undefined
  }
}

/**
 * Unlock the empty-password login keychain of a sandboxed account. macOS
 * resolves the default keychain from `$HOME/Library/Keychains`, so a non-system
 * account has to be unlocked before any `security find-generic-password` lookup
 * scoped to that home can succeed. Missing keychain files and failed unlocks are
 * both ignored: the caller falls back to the token file.
 * @param layout - account layout (or any object carrying `homeDir`).
 * @param run - helper command runner.
 */
export async function unlockAccountKeychain(layout: Pick<CredentialLayout, 'homeDir'>, run: CommandRunner): Promise<void> {
  const kcPath = join(layout.homeDir, 'Library', 'Keychains', 'login.keychain-db')
  if (!existsSync(kcPath)) return
  await run(['security', 'unlock-keychain', '-p', '', kcPath], 5_000, { HOME: layout.homeDir }).catch(() => undefined)
}

/**
 * Read one account's raw stored credential: the OS credential store first, the
 * `antigravity-oauth-token` file second. A blob the caller cannot use (`accept`
 * returns false) falls through to the file exactly as before.
 *
 * macOS resolves the default keychain from `$HOME/Library/Keychains`, so a
 * non-system account unlocks its own empty-password keychain first (only when
 * the file exists) and every lookup then runs with `HOME` pointing at it.
 * Windows keeps one machine-wide store, so only the machine account reads it;
 * a sandboxed account there depends on its own token file.
 * @param layout - account layout (or any object carrying these three fields).
 * @param run - helper command runner.
 * @param platform - host platform, injectable for tests.
 * @param accept - predicate deciding whether a raw blob is usable.
 * @returns the raw blob, or undefined when the account is not signed in.
 */
export async function readStoredCredentialRaw(
  layout: CredentialLayout,
  run: CommandRunner,
  platform: NodeJS.Platform = process.platform,
  accept: (raw: string) => boolean = () => true,
): Promise<string | undefined> {
  if (platform === 'darwin') {
    if (!layout.system) await unlockAccountKeychain(layout, run)
    const argv = ['security', 'find-generic-password', '-s', 'gemini', '-a', 'antigravity', '-w']
    const stored = layout.system ? await run(argv, 10_000) : await run(argv, 10_000, { HOME: layout.homeDir })
    if (stored.code === 0 && accept(stored.stdout)) return stored.stdout
  }
  if (platform === 'win32' && layout.system) {
    const stored = await readWindowsCredentialRaw(run)
    if (stored !== undefined && accept(stored)) return stored
  }
  const candidates = [
    join(layout.appDir, 'antigravity-oauth-token'),
    ...(!layout.system || platform !== 'darwin'
      ? [
        join(layout.homeDir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'),
        join(layout.homeDir, '.gemini', 'antigravity', 'antigravity-oauth-token'),
      ]
      : []),
  ]
  for (const file of candidates) {
    if (!existsSync(file)) continue
    try {
      const raw = readFileSync(file, 'utf8')
      if (accept(raw)) return raw
    } catch {
      // Try next candidate.
    }
  }
  return undefined
}
