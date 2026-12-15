<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { i18n, t } from '@/plugins/i18n'
  import { extensionList, useExtensionLatestVersion } from '@/modules/extension/reactive.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import {
    disableExtension,
    enableExtension,
    uninstallExtension,
    getOnlineExtensionDetail,
  } from '@/modules/extension/store/actions'
  import Modal from '@/components/material/Modal.svelte'
  import { installOrUpdate } from './shared'
  import Aside from './Aside.svelte'
  import { tooltip } from '../tooltips/attach.svelte'
  import Loading from '@/components/base/Loading.svelte'
  import Tab from '@/components/base/Tab.svelte'
  import Readme from './Readme.svelte'
  import Contributes from './Contributes.svelte'
  import { generateIdSimple } from '@/shared'

  let { onafterleave }: { onafterleave: () => void } = $props()

  let visible = $state(false)
  let ext: AnyListen.Extension.Extension | AnyListen.IPCExtension.RemoteOnlineDetail | null = $state.raw(null)
  let loadStats = $state({ loading: false, error: false, errorMessage: '' })

  let localExt = $derived($extensionList.find((e) => e.id == ext?.id))
  let latest = $derived.by(() => {
    if (!ext) return { val: false }
    return useExtensionLatestVersion(ext.id)
  })
  let info = $derived.by(() => {
    if (!ext) return null
    const version = /^\d/.test(ext.version) ? `v${ext.version}` : ext.version
    const grants = ext.grant?.map((g) => ({ id: g, icon: `ext_grant_${g}`, label: i18n.t(`extension__grant_${g}`) })) ?? []
    return { version, grants }
  })

  const tabList = $derived([
    { id: 'readme', label: $t('extension.detail_tab_readme') },
    { id: 'contributes', label: $t('extension.detail_tab_contributes') },
  ] as const)
  let tabValue = $state<(typeof tabList)[number]['id']>('readme')

  const closeModal = () => {
    visible = false
  }

  const handleInstall = async () => {
    if (!ext) return
    await installOrUpdate(ext)
  }

  const handleToggleEnable = () => {
    if (!ext) return
    if (localExt?.enabled) {
      void disableExtension(ext.id)
    } else {
      void enableExtension(ext.id)
    }
  }

  const handleUninstall = () => {
    if (!ext) return
    void uninstallExtension(ext.id)
    closeModal()
  }

  let extId: string | null = null
  let loadKey: string
  const loadExtensionDetail = async () => {
    if (!extId) return
    const key = generateIdSimple()
    loadKey = key
    loadStats = { loading: true, error: false, errorMessage: '' }
    try {
      const detail = await getOnlineExtensionDetail(extId)
      if (key != loadKey) return
      ext = detail
      loadStats.loading = false
    } catch (err) {
      console.log(err)
      if (key != loadKey) return
      loadStats = { loading: false, error: true, errorMessage: (err as Error).message }
    }
  }
  export const show = (_ext: AnyListen.Extension.Extension | AnyListen.IPCExtension.OnlineListItem) => {
    if ('internal' in _ext) {
      ext = _ext
      extId = null
      loadStats = { loading: false, error: false, errorMessage: '' }
    } else {
      ext = {
        ..._ext,
        grant: _ext.grant ?? [],
        contributes: {},
        main: '',
      } satisfies AnyListen.IPCExtension.RemoteOnlineDetail
      extId = _ext.id
      void loadExtensionDetail()
    }
    visible = true
  }
</script>

<Modal bind:visible teleport="#root" bgclose maxheight="84%" width="min(820px, 92vw)" {onafterleave} onclose={closeModal}>
  {#if ext}
    <main class="main">
      <div class="header">
        <div class="header__icon">
          <Image src={ext.icon} />
        </div>
        <div class="header__info">
          <h2 class="header__title" class:disabled={localExt && !localExt.enabled}>
            <span>{ext.name}</span>
            {#if ext.official}
              <span class="official" aria-label={$t('extension.official')} data-ignore-tip {@attach tooltip()}>
                <SvgIcon name="guarantee" />
              </span>
            {/if}
          </h2>
          <div class="header__meta">
            {#if ext.author}
              <span class="author">{ext.author}</span>
            {/if}
            <span class="version">{info!.version}</span>
            {#if localExt}
              <span style="flex: none;">
                {#if localExt.enabled}
                  <span class="status status--enabled">{$t('extension__type_enabled')}</span>
                {:else}
                  <span class="status status--disabled">{$t('extension__type_disabled')}</span>
                {/if}
              </span>
            {/if}
            {#if localExt?.errorMessage}
              <span
                class="error"
                aria-label={$t('extension.load_error', { msg: localExt.errorMessage })}
                data-ignore-tip
                {@attach tooltip()}
              >
                <SvgIcon name="warning" />
                <span>{localExt.errorMessage}</span>
              </span>
            {/if}
          </div>
          {#if info?.grants.length}
            <div class="header__grants">
              {#each info.grants as grant (grant.id)}
                <span class="grant-chip">
                  <SvgIcon name={grant.icon} />
                  <span>{grant.label}</span>
                </span>
              {/each}
            </div>
          {/if}
        </div>
        <div class="header__action">
          {#if localExt}
            {#if !latest.val}
              <Btn min variant="primary" onclick={handleInstall}>{$t('extension__action_update')}</Btn>
            {/if}
            <Btn min onclick={handleToggleEnable}>
              {localExt.enabled ? $t('extension__action_disable') : $t('extension__action_enable')}
            </Btn>
            <Btn min variant="danger" onclick={handleUninstall}>{$t('extension__action_uninstall')}</Btn>
          {:else}
            <Btn min variant="primary" onclick={handleInstall}>{$t('extension__action_install')}</Btn>
          {/if}
        </div>
      </div>
      <div class="body-split">
        <div class="left">
          <div class="tabs-bar">
            <Tab list={tabList} itemkey="id" itemlabel="label" bind:value={tabValue} min />
          </div>
          <div class="content">
            {#if tabValue == 'readme'}
              <Readme {ext} />
            {:else if tabValue == 'contributes'}
              <Contributes {ext} />
            {/if}
          </div>
          <Loading {...loadStats} onreload={loadExtensionDetail} />
        </div>
        <Aside {ext} {localExt} />
      </div>
    </main>
  {/if}
</Modal>

<style lang="less">
  main.main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-height: 0;
    padding: 0 20px 18px;
  }

  .header {
    display: flex;
    flex: none;
    flex-flow: row wrap;
    gap: 14px;
    align-items: flex-start;
    padding: 18px 0 14px;
    border-bottom: 1px solid var(--journal-line);

    &__icon {
      flex: none;
      width: 56px;
      height: 56px;
      overflow: hidden;
      border: 1px solid var(--journal-line);
      border-radius: var(--journal-radius-sm);
    }

    &__info {
      display: flex;
      flex: 1 1 220px;
      flex-flow: column nowrap;
      gap: 6px;
      min-width: 0;
    }

    &__title {
      display: flex;
      flex-flow: row nowrap;
      gap: 6px;
      align-items: center;
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 18px;
      font-weight: 700;
      color: var(--journal-ink);

      &.disabled {
        opacity: 0.65;
      }

      .official {
        flex: none;
        color: var(--journal-accent);
      }
    }

    &__meta {
      display: flex;
      flex-flow: row wrap;
      gap: 6px 12px;
      align-items: center;
      font-size: 12.5px;
      color: var(--journal-muted);

      .status {
        display: inline-flex;
        padding: 1px 8px;
        font-size: 11.5px;
        font-weight: 600;
        border-radius: 999px;

        &--enabled {
          color: var(--journal-accent);
          background: var(--journal-accent-soft);
        }

        &--disabled {
          color: var(--journal-muted);
          background: var(--journal-side);
        }
      }

      .error {
        display: inline-flex;
        gap: 4px;
        align-items: center;
        min-width: 0;
        color: var(--journal-danger);
        :global(svg) {
          flex: none;
          width: 15px;
          height: 15px;
        }
        > span {
          font-size: 12px;
          .mixin-ellipsis-1();
        }
      }
    }

    &__grants {
      display: flex;
      flex-flow: row wrap;
      gap: 6px;
    }

    &__action {
      display: flex;
      flex: none;
      flex-flow: row wrap;
      gap: 8px;
      margin-left: auto;
    }
  }

  .grant-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    font-size: 11.5px;
    color: var(--journal-muted);
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: 999px;

    :global(svg) {
      width: 12px;
      height: 12px;
      color: var(--journal-accent);
    }
  }

  .body-split {
    display: flex;
    flex: 1 1 auto;
    flex-flow: row nowrap;
    min-height: 0;
    padding-top: 12px;
  }

  .left {
    position: relative;
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-width: 0;
    padding-right: 16px;
    border-right: 1px solid var(--journal-line);
  }

  .tabs-bar {
    flex: none;
    border-bottom: 1px solid var(--journal-line);
  }

  .content {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-height: 0;
    padding-top: 12px;
    overflow: hidden;
  }

  @media (max-width: 640px) {
    .body-split {
      flex-flow: column nowrap;
      gap: 14px;
    }
    .left {
      padding-right: 0;
      border-right: none;
    }
  }
</style>
