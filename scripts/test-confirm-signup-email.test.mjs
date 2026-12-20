import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const html = readFileSync(new URL('../supabase-email-templates/confirm-signup.html', import.meta.url), 'utf8');

test('signup keeps one hosted confirmation link and one visible text code', () => {
  assert.equal(html.split('{{ .ConfirmationURL }}').length, 2);
  assert.equal(html.split('{{ .Token }}').length, 2);
  assert.match(html, /<a href="{{ \.ConfirmationURL }}"[^>]*>Verify my email<\/a>/);
  assert.match(html, /<p [^>]*>{{ \.Token }}<\/p>/);
});

test('the action and code remain legible if the client removes backgrounds', () => {
  assert.doesNotMatch(html, /gradient\(|(?:;|")\s*color:\s*(?:white|#fff(?:fff)?)\s*;|<img\b|display:\s*none/i);
  assert.match(html, /<a [^>]*color:#941023;[^>]*text-decoration:underline;/);
  assert.match(html, /<p [^>]*color:#172033;[^>]*>{{ \.Token }}/);
});