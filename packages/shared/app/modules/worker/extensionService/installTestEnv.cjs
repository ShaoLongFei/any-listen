const path=require('node:path')
// Apply the production build's compile-time Vite constants when exercising the
// workspace TypeScript directly under Node (no server or application build).
const esbuild = require(require.resolve('esbuild',{paths:[path.dirname(require.resolve('vite/package.json',{paths:[path.resolve(__dirname,'../../../../scripts')]}))]}))
const Module = require('node:module')
for (const utilsPath of [require.resolve('@any-listen/common/utils'),require.resolve('../../resources/utils.ts')]) {
const utils = new Module(utilsPath,module)
utils.filename=utilsPath
utils.paths=Module._nodeModulePaths(path.dirname(utilsPath))
utils._compile(esbuild.transformSync(require('node:fs').readFileSync(utilsPath,'utf8'),{loader:'ts',format:'cjs',define:{'import.meta.env':'{}'}}).code,utilsPath)
require.cache[utilsPath]=utils
}
