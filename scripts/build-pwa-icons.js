#!/usr/bin/env node
// Regenerates the PWA PNG icons from scripts/ge-pwa-master.jpg.
// Requires Python 3 and Pillow: python3 -m pip install Pillow
const { spawnSync } = require('child_process');
const path = require('path');

const script = path.join(__dirname, 'build-pwa-icons.py');
const result = spawnSync('python3', [script], { stdio: 'inherit' });
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status == null ? 1 : result.status);
