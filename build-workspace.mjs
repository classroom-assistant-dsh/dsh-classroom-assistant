// Rebuild the shipped single-file classroom workspace from the approved design
// and the small live-only CSS, markup and behaviour files.
// Usage: node classroom-assistant/build-workspace.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = name => fs.readFileSync(path.join(here, name), 'utf8')
const design = read('design/classroom-workspace-v1.html')
const designCss = design.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
if (!designCss) throw new Error('design/classroom-workspace-v1.html has no inline style block')

const html = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>课堂助教 · 总结与思维导图</title>',
  '<style>',
  designCss,
  '\n/* ==== live workspace ==== */\n',
  read('workspace-live.css'),
  '\n/* ==== appearance: theme, layout, reading size ==== */\n',
  read('workspace-appearance.css'),
  '\n/* ==== learning workspace: review, map tools, library ==== */\n',
  read('workspace-learning.css'),
  '</style>',
  '</head>',
  '<body>',
  read('workspace-live.body.html'),
  '<script>',
  read('workspace-appearance.js'),
  '</script>',
  '<script>',
  read('workspace-live.js'),
  '</script>',
  '<script>',
  read('workspace-learning.js'),
  '</script>',
  '</body>',
  '</html>',
  '',
].join('\n')
fs.writeFileSync(path.join(here, 'workspace.html'), html)
console.log('Built workspace.html:', Buffer.byteLength(html), 'bytes')
