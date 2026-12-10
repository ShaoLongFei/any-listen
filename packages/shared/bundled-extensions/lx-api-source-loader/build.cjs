// Offline build; both dependency versions are fixed by the workspace lockfile.
const fs = require('node:fs')
const path = require('node:path')
const esbuild = require('../../scripts/node_modules/esbuild')
if (esbuild.version !== '0.28.2') throw new Error('Unexpected esbuild version')
const {outputFiles: [output]} = esbuild.buildSync({
  absWorkingDir: __dirname, entryPoints: ['source/index.ts'], bundle: true, write: false,
  format: 'iife', target: 'es2022', minify: true, legalComments: 'none', external: ['any-listen'],
  nodePaths: [path.resolve(__dirname, '../../app/node_modules')],
})
const file = path.join(__dirname, 'bundled-main.js')
if (process.argv.includes('--check')) {
  if (!fs.readFileSync(file).equals(output.contents)) throw new Error('Fork build is out of date')
} else fs.writeFileSync(file, output.contents)
