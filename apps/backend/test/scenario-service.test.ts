import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScenarioService } from '../src/scenarios/scenario.service';
import type { AppConfig } from '../src/config/app-config';

function createService() {
  const dataDir = mkdtempSync(join(tmpdir(), 'scenario-test-'));
  const sourceDir = mkdtempSync(join(tmpdir(), 'scenario-src-'));
  const service = new ScenarioService({ dataDir, scenariosDir: sourceDir } as AppConfig);
  const cleanup = () => {
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(sourceDir, { recursive: true, force: true });
  };
  return { service, sourceDir, cleanup };
}

test('importContent stores pasted markdown without a source file', async () => {
  const { service, cleanup } = createService();
  try {
    const imported = await service.importContent('login.md', '# Old title\n1. Step');
    assert.equal(imported.title, 'Old title');
    assert.equal(imported.fileName, 'login.md');
    assert.equal(imported.sourcePath, undefined);
    assert.equal((await service.get(imported.id)).content, '# Old title\n1. Step');
    await assert.rejects(service.reimport(imported.id), /no source file/);
  } finally {
    cleanup();
  }
});

test('importContent uses the given title, or the first heading when none is given', async () => {
  const { service, cleanup } = createService();
  try {
    const titled = await service.importContent('a.md', '# Heading', 'My title');
    assert.equal(titled.title, 'My title');
    const untitled = await service.importContent('b.md', '# Heading');
    assert.equal(untitled.title, 'Heading');
  } finally {
    cleanup();
  }
});

test('importContent rejects non-markdown names and empty content', async () => {
  const { service, cleanup } = createService();
  try {
    await assert.rejects(service.importContent('notes.txt', '# Title'), /must end with .md/);
    await assert.rejects(service.importContent('a.md', '   '), /content is empty/);
  } finally {
    cleanup();
  }
});

test('importFolder imports new files once and re-import picks up edits to the file', async () => {
  const { service, sourceDir, cleanup } = createService();
  try {
    const source = join(sourceDir, 'login.md');
    writeFileSync(source, '# Old title\n1. Step');
    writeFileSync(join(sourceDir, 'notes.txt'), 'ignored');
    const first = await service.importFolder();
    assert.deepEqual(first.imported.map((s) => s.fileName), ['login.md']);
    assert.equal(first.imported[0].sourcePath, source);

    const second = await service.importFolder();
    assert.equal(second.imported.length, 0);
    assert.deepEqual(second.skipped, ['login.md']);

    writeFileSync(source, '# New title\n1. Other step');
    const reimported = await service.reimport(first.imported[0].id);
    assert.equal(reimported.id, first.imported[0].id);
    assert.equal(reimported.title, 'New title');
    assert.equal((await service.list()).length, 1);
  } finally {
    cleanup();
  }
});

test('importFolder fails when the scenarios folder is missing', async () => {
  const { service, sourceDir, cleanup } = createService();
  try {
    rmSync(sourceDir, { recursive: true, force: true });
    await assert.rejects(service.importFolder(), /Scenarios folder not found/);
  } finally {
    cleanup();
  }
});

test('updateContent keeps the source path of folder scenarios', async () => {
  const { service, sourceDir, cleanup } = createService();
  try {
    const source = join(sourceDir, 'a.md');
    writeFileSync(source, '# Title');
    const [imported] = (await service.importFolder()).imported;
    const edited = await service.updateContent(imported.id, '# Edited');
    assert.equal(edited.sourcePath, source);
    assert.equal(edited.title, 'Edited');
    await assert.rejects(service.updateContent(imported.id, '   '), /content is empty/);
  } finally {
    cleanup();
  }
});

test('remove deletes the scenario', async () => {
  const { service, cleanup } = createService();
  try {
    const imported = await service.importContent('a.md', '# Title');
    await service.remove(imported.id);
    assert.equal((await service.list()).length, 0);
    await assert.rejects(service.reimport(imported.id), /not found/);
  } finally {
    cleanup();
  }
});
