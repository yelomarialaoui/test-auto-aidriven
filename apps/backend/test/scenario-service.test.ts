import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScenarioService } from '../src/scenarios/scenario.service';
import type { AppConfig } from '../src/config/app-config';

function createService() {
  const dataDir = mkdtempSync(join(tmpdir(), 'scenario-test-'));
  const service = new ScenarioService({ dataDir } as AppConfig);
  const sourceDir = mkdtempSync(join(tmpdir(), 'scenario-src-'));
  const cleanup = () => {
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(sourceDir, { recursive: true, force: true });
  };
  return { service, sourceDir, cleanup };
}

test('importFile stores the scenario and re-import picks up edits to the source file', async () => {
  const { service, sourceDir, cleanup } = createService();
  try {
    const source = join(sourceDir, 'login.md');
    writeFileSync(source, '# Old title\n1. Step');
    const imported = await service.importFile(source);
    assert.equal(imported.title, 'Old title');
    assert.equal(imported.sourcePath, source);

    writeFileSync(source, '# New title\n1. Other step');
    const reimported = await service.reimport(imported.id);
    assert.equal(reimported.id, imported.id);
    assert.equal(reimported.title, 'New title');
    assert.equal((await service.get(imported.id)).content, '# New title\n1. Other step');
    assert.equal((await service.list()).length, 1);
  } finally {
    cleanup();
  }
});

test('importFile rejects non-markdown and missing files', async () => {
  const { service, sourceDir, cleanup } = createService();
  try {
    const txt = join(sourceDir, 'notes.txt');
    writeFileSync(txt, '# Title');
    await assert.rejects(service.importFile(txt), /must be a .md file/);
    await assert.rejects(service.importFile(join(sourceDir, 'missing.md')), /Cannot read scenario file/);
  } finally {
    cleanup();
  }
});

test('updateContent keeps the source path and reimport needs a source', async () => {
  const { service, sourceDir, cleanup } = createService();
  try {
    const source = join(sourceDir, 'a.md');
    writeFileSync(source, '# Title');
    const imported = await service.importFile(source);
    const edited = await service.updateContent(imported.id, '# Edited');
    assert.equal(edited.sourcePath, source);
    assert.equal(edited.title, 'Edited');

    const pasted = await service.updateContent(imported.id, '# Still edited');
    assert.equal(pasted.id, imported.id);
    await assert.rejects(service.updateContent(imported.id, '   '), /content is empty/);
  } finally {
    cleanup();
  }
});

test('remove deletes the scenario', async () => {
  const { service, sourceDir, cleanup } = createService();
  try {
    const source = join(sourceDir, 'a.md');
    writeFileSync(source, '# Title');
    const imported = await service.importFile(source);
    await service.remove(imported.id);
    assert.equal((await service.list()).length, 0);
    await assert.rejects(service.reimport(imported.id), /not found/);
  } finally {
    cleanup();
  }
});
