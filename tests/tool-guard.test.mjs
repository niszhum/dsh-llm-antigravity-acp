import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answerPermission, isRemoteOrDevicePath } from '../lib/tool-bridge.js'
import { isTruncatedImage } from '../lib/history.js'

const BS = '\\'
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9])

test('isTruncatedImage rejects provably incomplete containers and passes unknown ones', () => {
  assert.equal(isTruncatedImage(PNG_1PX, 'image/png'), false, 'complete PNG')
  assert.equal(isTruncatedImage(PNG_1PX.subarray(0, PNG_1PX.length - 20), 'image/png'), true, 'PNG missing IEND')
  assert.equal(isTruncatedImage(Buffer.alloc(0), 'image/png'), true, 'empty buffer')
  assert.equal(isTruncatedImage(Buffer.from([0x00, 0x11, 0x22]), 'image/png'), true, 'PNG without magic')
  assert.equal(isTruncatedImage(JPEG, 'image/jpeg'), false, 'complete JPEG')
  assert.equal(isTruncatedImage(JPEG.subarray(0, JPEG.length - 2), 'image/jpeg'), true, 'JPEG missing EOI')
  assert.equal(isTruncatedImage(Buffer.from([0x00, 0x01, 0x02]), 'image/avif'), false, 'unknown container passes through')
})

test('isRemoteOrDevicePath classifies every Windows remote, device and NT form without touching the filesystem', { skip: process.platform !== 'win32' ? 'Windows-only path rules' : false }, () => {
  assert.equal(isRemoteOrDevicePath(BS + BS + 'server' + BS + 'share' + BS + 'payload.txt'), true, 'UNC share')
  assert.equal(isRemoteOrDevicePath('//server/share/payload.txt'), true, 'UNC in forward slashes')
  assert.equal(isRemoteOrDevicePath(BS + BS + '.' + BS + 'PhysicalDrive0'), true, 'device namespace')
  assert.equal(isRemoteOrDevicePath(BS + BS + '?' + BS + 'GLOBALROOT' + BS + 'Device' + BS + 'Harddisk0'), true, 'NT object path')
  assert.equal(isRemoteOrDevicePath(BS + BS + '?' + BS + 'C:' + BS + 'long' + BS + 'path.txt'), false, 'drive-letter long path is local')
  assert.equal(isRemoteOrDevicePath('C:' + BS + 'Users' + BS + 'file.txt'), false, 'ordinary local path')
})

test('native workspace-write rejects Windows remote, device and NT object paths', { skip: process.platform !== 'win32' ? 'Windows-only path rules' : false }, () => {
  const projectDir = mkdtempSync(join(tmpdir(), 'agy-guard-'))
  try {
    const state = {
      sessionId: 's1',
      tenantKey: 't1',
      turnLive: true,
      engineMode: 'native',
      sandboxMode: 'workspace-write',
      sessionCwd: projectDir,
      writableRoots: [projectDir],
      reportedToolCalls: new Map(),
      advertisedToolNames: new Set(),
    }
    const options = [{ optionId: 'allow-1', kind: 'allow_once' }, { optionId: 'reject-1', kind: 'reject_once' }]
    const ask = (path, id) => answerPermission(state, {
      sessionId: 's1',
      toolCall: { toolCallId: id, name: 'write_file', kind: 'edit', rawInput: { Path: path } },
      options,
    }, { hasHandshake: () => true, warn: () => undefined })
    const rejected = { outcome: 'selected', optionId: 'reject-1' }
    const allowed = { outcome: 'selected', optionId: 'allow-1' }

    assert.deepEqual(ask(BS + BS + 'server' + BS + 'share' + BS + 'payload.txt', 'tc-unc'), rejected, 'UNC share rejected')
    assert.deepEqual(ask('file://server/share/payload.txt', 'tc-unc-uri'), rejected, 'UNC file URI rejected')
    assert.deepEqual(ask(BS + BS + '.' + BS + 'PhysicalDrive0', 'tc-dev'), rejected, 'device namespace rejected')
    assert.deepEqual(ask(BS + BS + '?' + BS + 'GLOBALROOT' + BS + 'Device' + BS + 'Harddisk0', 'tc-nt'), rejected, 'NT object path rejected')
    assert.deepEqual(ask('file:///' + projectDir.replace(/\\/g, '/') + '/ok.txt', 'tc-local-uri'), allowed, 'local file URI still allowed')
    assert.deepEqual(ask(join(projectDir, 'ok.txt'), 'tc-local'), allowed, 'local path still allowed')
  } finally {
    rmSync(projectDir, { recursive: true, force: true })
  }
})
