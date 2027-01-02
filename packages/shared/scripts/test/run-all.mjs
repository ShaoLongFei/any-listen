#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
export const tsxBin = path.join(rootDir, 'packages/shared/scripts/node_modules/.bin/tsx')

export const tsxTests = [
  'packages/desktop/src/app/userDataMigration.test.ts',
  'packages/desktop/src/renderer/winMain/coverReferer.test.ts',
  'packages/desktop/src/shared/ipc/main.test.ts',
  'packages/web-server/build-config/vite.config.web.test.ts',
  'packages/web-server/src/app/shared/store.test.ts',
  'packages/web-server/src/middleware/security.test.ts',
  'packages/web-server/src/middleware/shared/stream-file.test.ts',
  'packages/web-server/src/modules/ipc/auth.test.ts',
  'packages/web-server/src/modules/observability/observability.test.ts',
  'packages/shared/nodejs/lrcTool.test.ts',
  'packages/shared/nodejs/request.test.ts',
  'packages/shared/nodejs/Store.test.ts',
  'packages/shared/app/modules/resources/coverUrl.test.ts',
  'packages/shared/app/modules/catalog/catalog.test.ts',
  'packages/shared/app/modules/catalog/searchAggregator.test.ts',
  'packages/shared/app/modules/sources/sources.test.ts',
  'packages/shared/app/modules/cache/trackCache.test.ts',
  'packages/shared/app/modules/download/downloadDb.test.ts',
  'packages/shared/app/modules/download/downloadModules.test.ts',
  'packages/shared/app/modules/download/filePool.test.ts',
  'packages/shared/app/modules/download/manager.test.ts',
  'packages/shared/app/modules/download/playbackAsset.test.ts',
  'packages/shared/app/modules/download/syncHook.test.ts',
  'packages/shared/app/modules/proxyServer/cache.test.ts',
  'packages/shared/app/modules/proxyServer/cacheRange.test.ts',
  'packages/shared/app/modules/resources/audioProbe.test.ts',
  'packages/shared/app/modules/resources/commentAggregate.test.ts',
  'packages/shared/app/modules/resources/musicPic.test.ts',
  'packages/shared/app/modules/resources/prepare.test.ts',
  'packages/shared/app/modules/resources/race.test.mjs',
  'packages/shared/app/modules/resources/sourceDiagnostics.test.ts',
  'packages/shared/app/modules/resources/sourceScore.test.ts',
  'packages/shared/app/modules/resources/winnerCache.test.mjs',
  'packages/shared/app/modules/roam/roam.test.ts',
  'packages/shared/app/utils/boundarySchemas.test.ts',
  'packages/shared/app/modules/worker/dbService/storageV1.test.ts',
  'packages/shared/app/modules/worker/extensionService/loaderPool.test.cjs',
  'packages/shared/common/trackId.test.ts',
  'packages/shared/domain/domain.test.ts',
  'packages/shared/contracts/golden-contracts.test.ts',
  'packages/shared/host-core/src/__tests__/boundary.test.ts',
  'packages/shared/host-core/src/__tests__/handlers.test.ts',
  'packages/shared/host-core/src/__tests__/modules.test.ts',
  'packages/shared/host-core/src/__tests__/preload.test.ts',
  'packages/view-main/src/components/CommandPalette/commandPalette.test.ts',
  'packages/view-main/src/components/base/imageRetry.test.ts',
  'packages/view-main/src/components/common/LyricCard/renderPostcard.test.ts',
  'packages/view-main/src/components/common/MusicComment/commentModalCore.test.ts',
  'packages/view-main/src/components/layout/PlayDetail/RightLyric/components/lyricOffset.test.ts',
  'packages/view-main/src/components/layout/PlayDetail/shared/hotCommentsCore.test.ts',
  'packages/view-main/src/modules/player/audio/loudnessNormalizer.test.ts',
  'packages/view-main/src/modules/player/audio/predictivePrefetch.test.ts',
  'packages/view-main/src/modules/resource/musicComment/sourcesCore.test.ts',
  'packages/view-main/src/modules/theme/skinStorage.test.ts',
  'packages/view-main/src/modules/player/store/playlistLoader.test.ts',
  'packages/view-main/src/modules/player/store/queueNavigation.test.mjs',
  'packages/view-main/src/modules/player/store/successors.test.mjs',
  'packages/view-main/src/modules/player/init/playerSeekedEvent.test.ts',
  'packages/view-main/src/modules/player/playerState.test.ts',
  'packages/view-main/src/modules/setting/settingCommit.test.ts',
  'packages/view-main/src/stores/entities.test.ts',
  'packages/view-lyric/src/modules/lyric/snapshotSync.test.ts',
  'packages/view-main/src/modules/resource/search/history.test.mjs',
  'packages/view-main/src/shared/cache/clientResourceCache.test.ts',
  'packages/view-main/src/shared/dateFormat2.test.ts',
  'packages/view-main/src/shared/storage/browserStorage.test.ts',
]

export const nodeTests = [
  'packages/desktop/src/modules/theme/theme.test.mjs',
  'packages/shared/app/modules/worker/extensionService/bundled.test.mjs',
  'packages/shared/app/modules/worker/extensionService/readiness.test.mjs',
  'packages/shared/app/modules/worker/extensionService/vm/hostContext/apis/isolateContext.test.mjs',
  'packages/shared/app/modules/worker/extensionService/vm/hostContext/apis/isolateLimits.test.mjs',
  'packages/shared/scripts/test/coverage.test.mjs',
  'packages/shared/scripts/test/db-cache-expiry.test.mjs',
  'packages/shared/scripts/test/device-account-isolation.test.mjs',
  'packages/shared/scripts/test/diagnostics-access.test.mjs',
  'packages/shared/scripts/test/monthly-report.test.mjs',
  'packages/shared/scripts/test/music-url-race.test.mjs',
  'packages/shared/scripts/test/playback-fixture.test.mjs',
  'packages/shared/scripts/test/prefetch-integration.test.mjs',
  'packages/shared/scripts/test/resource-cache-paths.test.mjs',
  'packages/shared/scripts/test/seed-canary-library.test.mjs',
  'packages/shared/web/lyric-font-player/lyricPlayer.test.mjs',
  'packages/view-main/src/components/apis/tooltips/tipTarget.test.mjs',
  'packages/view-main/src/components/common/PreparationBadge.test.mjs',
  'packages/view-main/src/components/layout/PlayDetail/ambientWallMotion.test.mjs',
  'packages/view-main/src/components/layout/PlayDetail/coverToggle.test.mjs',
  'packages/view-main/src/components/layout/PlayDetail/lyricOptionsPlacement.test.mjs',
  'packages/view-main/src/modules/player/init/chartPreparation.test.mjs',
  'packages/view-main/src/modules/player/init/errorPolicy.test.mjs',
  'packages/view-main/src/modules/player/store/metadataLoader.test.mjs',
  'packages/view-main/src/modules/player/store/playbackFsm.test.mjs',
  'packages/view-main/src/modules/player/trace.test.mjs',
  'packages/view-main/src/plugins/player/crossfade.test.mjs',
  'packages/view-main/src/plugins/player/jamesdsp/jamesdsp.test.mjs',
  'packages/view-main/src/views/Online/catalog-route.test.mjs',
  'packages/view-main/src/views/Online/catalog.test.mjs',
]

const run = (cmd, args, label) => {
  console.log(`\n==> Running ${label} (${args.length - 1} files)`)
  const result = spawnSync(cmd, args, {
    cwd: rootDir,
    stdio: 'inherit',
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  run(tsxBin, ['--test', ...tsxTests], 'tsx unit/integration suite')
  run(process.execPath, ['--test', ...nodeTests], 'node unit/integration suite')
}
