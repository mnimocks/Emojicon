const assert = require('node:assert/strict');
const test = require('node:test');
const {
  toJsx,
  toTsx,
  toVue,
  toSvelte,
  toTailwindSnippet,
  componentFileName,
  componentName,
} = require('../export-formats');

const SAMPLE = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="1.75"><circle cx="12" cy="12" r="6"/></svg>';

function openTag(source) {
  const match = String(source).match(/<svg\b[^>]*>/);
  assert.ok(match, 'expected an <svg> opening tag');
  return match[0];
}

test('React JSX puts size and width/height before spread props so caller overrides win', () => {
  const jsx = toJsx(SAMPLE, 'heart');
  assert.match(jsx, /export function Heart\(\{ size = 24, \.\.\.props \} = \{\}\)/);
  const tag = openTag(jsx);
  assert.match(tag, /width=\{size\}/);
  assert.match(tag, /height=\{size\}/);
  assert.ok(tag.indexOf('width={size}') < tag.indexOf('{...props}'));
  assert.ok(tag.indexOf('height={size}') < tag.indexOf('{...props}'));
  assert.equal(/\swidth="24"/.test(tag), false);
  assert.equal(/\sheight="24"/.test(tag), false);
  assert.equal(componentFileName('heart', 'jsx'), 'Heart.jsx');
});

test('React TSX emits typed size props and the same override order', () => {
  const tsx = toTsx(SAMPLE, 'heart outline');
  assert.match(tsx, /import type \{ SVGProps \} from 'react'/);
  assert.match(tsx, /export type HeartOutlineProps = SVGProps<SVGSVGElement> & \{ size\?: number \| string \}/);
  assert.match(tsx, /export function HeartOutline\(\{ size = 24, \.\.\.props \}: HeartOutlineProps\)/);
  const tag = openTag(tsx);
  assert.ok(tag.indexOf('width={size}') < tag.indexOf('{...props}'));
  assert.ok(tag.indexOf('height={size}') < tag.indexOf('{...props}'));
  assert.equal(componentFileName('heart outline', 'tsx'), 'HeartOutline.tsx');
});

test('Vue SFC exposes a size prop and binds caller attrs last', () => {
  const vue = toVue(SAMPLE, 'heart');
  assert.match(vue, /defineProps\(\{\n  size: \{ type: \[Number, String\], default: 24 \}/);
  const tag = openTag(vue);
  assert.match(tag, /:width="size"/);
  assert.match(tag, /:height="size"/);
  assert.ok(tag.indexOf(':width="size"') < tag.indexOf('v-bind="$attrs"'));
  assert.match(vue, /stroke-width="1.75"/);
  assert.equal(componentFileName('heart', 'vue'), 'Heart.vue');
});

test('Svelte component exports size and rest props after width and height', () => {
  const svelte = toSvelte(SAMPLE, 'heart');
  assert.match(svelte, /export let size = 24/);
  const tag = openTag(svelte);
  assert.match(tag, /width=\{size\}/);
  assert.match(tag, /height=\{size\}/);
  assert.ok(tag.indexOf('width={size}') < tag.indexOf('{...$$restProps}'));
  assert.equal(componentFileName('heart', 'svelte'), 'Heart.svelte');
  assert.equal(componentName('heart'), 'Heart');
});

test('currentColor rewrite and Tailwind snippet follow the export toggle', () => {
  const jsx = toJsx(SAMPLE, 'heart', { currentColor: true });
  assert.match(jsx, /stroke="currentColor"/);
  assert.equal(jsx.includes('#18181b'), false);
  const vue = toVue(SAMPLE, 'heart', { currentColor: true });
  assert.match(vue, /stroke="currentColor"/);
  const svelte = toSvelte(SAMPLE, 'heart', { currentColor: true });
  assert.match(svelte, /stroke="currentColor"/);
  const tsx = toTsx(SAMPLE, 'heart', { currentColor: true });
  assert.match(tsx, /stroke="currentColor"/);
  assert.equal(
    toTailwindSnippet('heart', { currentColor: true }),
    '<Heart className="w-6 h-6 text-indigo-500" />\n',
  );
  assert.equal(
    toTailwindSnippet('heart'),
    '<Heart className="w-6 h-6" />\n',
  );
  const multi = toJsx('<svg viewBox="0 0 2 2"><path fill="#000" d="M0 0h1v1H0z"/><path fill="#f00" d="M1 1h1v1H1z"/></svg>', 'duo', { currentColor: true });
  assert.equal(multi.includes('currentColor'), false);
});

test('component export sanitizes scripts and handlers before emitting source', () => {
  const dirty = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" onclick="alert(1)"><script>alert(1)</script><path d="M0 0h8v8H0z"/></svg>';
  for (const source of [toJsx(dirty, 'x'), toTsx(dirty, 'x'), toVue(dirty, 'x'), toSvelte(dirty, 'x')]) {
    assert.equal(/onclick|alert\s*\(|<script>alert/i.test(source), false);
    assert.match(source, /<path /);
  }
});
