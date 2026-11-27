import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBestElement, type PageElement } from '../src/browser/element-resolver.js';

const el = (ref: string, role: string, name: string): PageElement => ({ ref, role, name, tag: role, disabled: false });

test('a short label inside a longer description does not match an unrelated button', () => {
  const elements = [el('e14', 'button', 'Export')];
  assert.equal(findBestElement('Request Export', elements).kind, 'none');
});

test('a description with extra role words still matches its label', () => {
  const elements = [el('e6', 'button', 'Log in / Register'), el('e7', 'button', 'Sign In')];
  const match = findBestElement('Log in / Register button', elements);
  assert.equal(match.kind === 'found' && match.element.ref, 'e6');
});
