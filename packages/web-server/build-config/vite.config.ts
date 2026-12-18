import { execSync, spawn } from 'node:child_process'
import { builtinModules } from 'node:module'
import path from 'node:path'

import type { UserConfig } from 'vite'

export { buildConfig as buildPreloadConfig } from './vite.config.web'

const isProd = process.env.NODE_ENV == 'production'
const isAndroid = process.env.ANY_LISTEN_ANDROID === '1'
const rootPath = path.join(__dirname, '../../../')
const projectPath = path.join(rootPath, 'packages/web-server')

export const runServer = (onLog: (data: Buffer, color: 'red' | 'blue') => void) => {
  let args = [path.join(projectPath, 'index.cjs')]

  // detect yarn or npm and process commandline args accordingly
  if (process.env.npm_execpath?.endsWith('yarn.js')) {
    args = args.concat(process.argv.slice(3))
  } else if (process.env.npm_execpath?.endsWith('npm-cli.js')) {
    args = args.concat(process.argv.slice(2))
  } else if (process.env.npm_execpath?.endsWith('pnpm.cjs')) {
    args = args.concat(process.argv.slice(2))
  }

  const webProcess = spawn('node', args, {
    cwd: projectPath,
    env: {
      NODE_OPTIONS: '--enable-source-maps',
      // reference https://maxschmitt.me/posts/error-spawn-node-enoent-node-js-child-process
      PATH: process.env.PATH,
    },
  })

  webProcess.stdout.on('data', (data: Buffer) => {
    onLog(data, 'blue')
  })
  webProcess.stderr.on('data', (data: Buffer) => {
    onLog(data, 'red')
  })

  webProcess.on('close', () => {
    process.exit()
  })

  return webProcess
}

export const buildConfig = (mode: string): UserConfig => {
  const gitInfo = {
    commit_id: '',
    commit_date: '',
  }
  try {
    if (!execSync('git status --porcelain').toString().trim()) {
      gitInfo.commit_id = execSync('git log -1 --pretty=format:"%H"').toString().trim()
      gitInfo.commit_date = execSync('git log -1 --pretty=format:"%ad" --date=iso-strict').toString().trim()
    } else if (process.env.IS_CI) {
      console.error('Working directory is not clean')
      process.exit(1)
    }
  } catch (err) {
    if (process.env.IS_CI) {
      const commitId = process.env.GIT_COMMIT_ID
      const commitDate = process.env.GIT_COMMIT_DATE
      if (!commitId || !commitDate) {
        throw new Error('GIT_COMMIT_ID and GIT_COMMIT_DATE environment variables are required in CI', { cause: err })
      }
      gitInfo.commit_id = commitId
      gitInfo.commit_date = commitDate
    }
  }

  return {
    mode,
    root: projectPath,
    base: './',
    publicDir: false,
    logLevel: 'warn',
    resolve: {
      alias: {
        '@': path.join(projectPath, 'src'),
        'node:sqlite': path.join(projectPath, 'build-config/sqlite.js'),
        ...(isAndroid
          ? {
              '@any-listen/nodejs/request': path.join(rootPath, 'packages/shared/nodejs/request.node18.ts'),
              'better-sqlite3': path.join(rootPath, 'packages/android/.cache/better-sqlite3-src/lib/index.js'),
            }
          : {}),
      },
      conditions: ['module', 'node', 'default', 'development|production'],
      mainFields: ['module', 'jsnext:main', 'jsnext'],
    },
    plugins: isAndroid
      ? [
          {
            name: 'any-listen-android-node18-compat',
            enforce: 'pre',
            async resolveId(source, importer, options) {
              if (source === './request' || source === '../request') {
                const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
                if (resolved?.id.endsWith(path.join('packages/shared/nodejs/request.ts'))) {
                  return path.join(rootPath, 'packages/shared/nodejs/request.node18.ts')
                }
              }
              return null
            },
            renderChunk(code) {
              // nodejs-mobile v18 is built with --with-intl=none (no ICU), so \p{...} regexes throw SyntaxError.
              const patched = code
                .replace('/^[$_\\p{ID_Start}]$/u', '/^[$_a-zA-Z\\u00C0-\\uFFFF]$/')
                .replace('/^[$\\u200c\\u200d\\p{ID_Continue}]$/u', '/^[$\\u200c\\u200d_a-zA-Z0-9\\u00C0-\\uFFFF]$/')
                .replace('/^\\p{L}$/u', '/^[a-zA-Z\\u00C0-\\u024F\\u0370-\\u1FFF\\u2C00-\\uD7FF\\uF900-\\uFFFF]$/')
                .replace('/^\\p{M}$/u', '/^[\\u0300-\\u036F\\u1AB0-\\u1AFF\\u1DC0-\\u1DFF\\u20D0-\\u20FF\\uFE20-\\uFE2F]$/')
                .replace('/^\\p{Zs}$/u', '/^[ \\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000]$/')
                .replace('/^\\p{C}$/u', '/^[\\u0000-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u2028-\\u202E\\uFEFF]$/')
                .replace('/^[\\p{C}\\p{Z}]$/u', '/^[\\u0000-\\u0020\\u007F-\\u00A0\\u1680\\u2000-\\u200F\\u2028-\\u202F\\u205F\\u3000\\uFEFF]$/')
              return patched === code ? null : { code: patched, map: null }
            },
          },
        ]
      : [],
    build: {
      target: 'node16',
      // lib: {
      //   entry: 'src/index.ts',
      //   formats: ['cjs'],
      //   fileName: 'main',
      // },
      outDir: isProd ? path.join(rootPath, 'build/server') : path.join(projectPath, 'server'),
      emptyOutDir: false,
      reportCompressedSize: false,
      modulePreload: false,
      // assetsDir: 'chunks',
      sourcemap: !isProd,
      minify: false,
      watch: isProd
        ? null
        : {
            buildDelay: 500,
          },
      commonjsOptions: {
        // dynamicRequireTargets: ['*.js'],
        ignoreDynamicRequires: true,
      },
      rolldownOptions: {
        external: [
          // /node_modules/,
          // 'better-sqlite3',
          ...(isAndroid ? ['bindings'] : []),
          ...builtinModules.flatMap((m) => [m, `node:${m}`]).filter((m) => m != 'node:sqlite'),
        ],
        input: {
          index: path.join(projectPath, 'src/index.ts'),
          'db-service.worker': path.join(rootPath, 'packages/shared/app/modules/worker/dbService/index.ts'),
          'util-service.worker': path.join(rootPath, 'packages/shared/app/modules/worker/utilService/index.ts'),
          'extension-service.worker': path.join(rootPath, 'packages/shared/app/modules/worker/extensionService/index.ts'),
        },
        output: {
          entryFileNames: '[name].js',
          chunkFileNames: '[name].js',
          format: 'cjs',
          ...(isAndroid
            ? {
                banner: `if(!Array.prototype.toReversed)Object.defineProperty(Array.prototype,"toReversed",{value:function(){return this.slice().reverse()},configurable:true,writable:true});if(!Array.prototype.toSorted)Object.defineProperty(Array.prototype,"toSorted",{value:function(c){return this.slice().sort(c)},configurable:true,writable:true});if(!Array.prototype.toSpliced)Object.defineProperty(Array.prototype,"toSpliced",{value:function(s,d,...a){const r=this.slice();r.splice(s,d,...a);return r},configurable:true,writable:true});if(!Array.prototype.with)Object.defineProperty(Array.prototype,"with",{value:function(i,v){const r=this.slice();const k=i<0?r.length+i:i;if(k<0||k>=r.length)throw new RangeError("Invalid index");r[k]=v;return r},configurable:true,writable:true});if(!Promise.withResolvers)Promise.withResolvers=function(){let resolve,reject;const promise=new Promise((res,rej)=>{resolve=res;reject=rej});return{promise,resolve,reject}};if(!Object.groupBy)Object.groupBy=function(items,fn){const o=Object.create(null);let i=0;for(const x of items){const k=fn(x,i++);(o[k]||(o[k]=[])).push(x)}return o};if(typeof AbortSignal!=="undefined"&&!AbortSignal.any)AbortSignal.any=function(signals){const c=new AbortController();for(const s of signals){if(!s)continue;if(s.aborted){c.abort(s.reason);return c.signal}s.addEventListener("abort",()=>c.abort(s.reason),{once:true})}return c.signal};`,
              }
            : {}),
          // manualChunks(id, info) {
          // //   return 'main'
          // },
          // experimentalMinChunkSize: 50_000,
        },
        logLevel: 'warn',
      },
    },
    define: {
      'process.env.NODE_ENV': `"${process.env.NODE_ENV!}"`,
      'process.env.WS_NO_BUFFER_UTIL': 'true',
      'process.env.WS_NO_UTF_8_VALIDATE': 'true',
      __GIT_COMMIT__: `"${gitInfo.commit_id}"`,
      __GIT_COMMIT_DATE__: `"${gitInfo.commit_date}"`,
      // __QRC_DECODE_NODE_PATH__: `"${(isProd ? '../../build/Release' : path.join(rootPath, 'build/Release')).replace(/\\/g, '\\\\')}"`,
    },
    // cacheDir: path.join(rootPath, 'node_modules/.vite/main'),
  }
}
