<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { i18n, t } from '@/plugins/i18n'
  import ActionBtnOnline from './ActionBtnOnline.svelte'
  import { extT } from '@/modules/extension/i18n'
  import { tooltip } from '@/components/apis/tooltips/attach.svelte'
  import { installOrUpdate } from './shared'

  let { ext, onshowdetail }: { ext: AnyListen.IPCExtension.OnlineListItem; onshowdetail: () => void } = $props()
  let version = $derived(
    !ext.installed || ext.currentVersion == ext.version ? `v${ext.version}` : `v${ext.currentVersion} → v${ext.version}`
  )
  let grants = $derived(ext.grant?.map((g) => ({ id: g, icon: `ext_grant_${g}`, label: i18n.t(`extension__grant_${g}`) })) ?? [])
</script>

<li class="list-item" class:disabled={ext.installed && !ext.enabled}>
  <div class="top">
    <button type="button" class="detail-trigger" onclick={onshowdetail}>
      <div class="left">
        <Image src={ext.icon} />
      </div>
      <div class="right">
        <div class="title">
          <h3>{ext.name}</h3>
          {#if ext.official}
            <span class="official" aria-label={$t('extension.official')} data-ignore-tip {@attach tooltip()}>
              <SvgIcon name="guarantee" />
            </span>
          {/if}
          {#if ext.installed}
            <span class="status-pill" class:enabled={ext.enabled}>
              {ext.enabled ? $t('extension__type_enabled') : $t('extension__type_disabled')}
            </span>
          {/if}
        </div>
        {#if ext.description}
          <p class="desc">{$extT(ext.id, ext.description)}</p>
        {/if}
      </div>
    </button>
  </div>
  <div class="footer">
    <div class="left">
      {#if grants.length}
        <div class="grant">
          {#each grants as grant (grant.id)}
            <span aria-label={grant.label} data-ignore-tip {@attach tooltip()}><SvgIcon name={grant.icon} /></span>
          {/each}
        </div>
      {/if}
      <span class="meta-text" aria-label={version}>{version}</span>
      {#if ext.author}
        <span class="author">{ext.author}</span>
      {/if}
    </div>
    <div class="right">
      {#if ext.installed}
        {#if ext.currentVersion != ext.version}
          <Btn
            min
            variant="primary"
            onclick={async () => {
              await installOrUpdate(ext)
            }}
          >
            {ext.latest ? $t('extension__action_downgrade') : $t('extension__action_update')}
          </Btn>
        {/if}
        <ActionBtnOnline {ext} />
      {:else}
        <Btn
          min
          variant="primary"
          onclick={async () => {
            await installOrUpdate(ext)
          }}
        >
          {$t('extension__action_install')}
        </Btn>
      {/if}
    </div>
  </div>
</li>

<style lang="less">
  .list-item {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    min-width: 0;
    padding: 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    transition:
      border-color 0.16s ease,
      box-shadow 0.16s ease;

    &:hover {
      border-color: var(--journal-line-strong);
      box-shadow: var(--journal-shadow-sm);
    }

    &.disabled {
      background-color: var(--journal-paper);
      h3,
      .desc {
        opacity: 0.72;
      }
    }
  }

  .top {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
  }

  .detail-trigger {
    display: flex;
    flex-flow: row nowrap;
    gap: 12px;
    align-items: flex-start;
    width: 100%;
    padding: 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: none;

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
      border-radius: var(--journal-radius-sm);
    }

    &:hover h3 {
      color: var(--journal-accent);
    }

    .left {
      flex: none;
      width: 48px;
      height: 48px;
      overflow: hidden;
      border: 1px solid var(--journal-line);
      border-radius: var(--journal-radius-sm);
    }

    .right {
      display: flex;
      flex: 1 1 auto;
      flex-flow: column nowrap;
      gap: 4px;
      min-width: 0;

      .title {
        display: flex;
        flex-flow: row nowrap;
        gap: 6px;
        align-items: center;
        min-width: 0;

        h3 {
          flex: 1 1 auto;
          min-width: 0;
          margin: 0;
          font-size: 14px;
          font-weight: 600;
          color: var(--journal-ink);
          transition: color 0.16s ease;
          .mixin-ellipsis-1();
        }

        .official {
          display: inline-flex;
          flex: none;
          color: var(--journal-accent);
        }
      }

      .desc {
        margin: 0;
        font-size: 12.5px;
        line-height: 1.45;
        color: var(--journal-muted);
        .mixin-ellipsis-2();
      }
    }
  }

  .status-pill {
    flex: none;
    padding: 1px 7px;
    font-size: 11px;
    font-weight: 600;
    color: var(--journal-muted);
    background-color: var(--journal-side);
    border-radius: 999px;

    &.enabled {
      color: var(--journal-accent);
      background-color: var(--journal-accent-soft);
    }
  }

  .footer {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    padding-top: 8px;
    border-top: 1px solid var(--journal-line);

    .left {
      display: flex;
      flex: 1 1 auto;
      flex-flow: row nowrap;
      gap: 8px;
      align-items: center;
      min-width: 0;

      .grant {
        display: inline-flex;
        flex: none;
        gap: 6px;
        color: var(--journal-accent);
        :global(svg) {
          width: 14px;
          height: 14px;
        }
      }

      .meta-text {
        flex: none;
        font-size: 12px;
        color: var(--journal-muted);
        font-variant-numeric: tabular-nums;
      }

      .author {
        min-width: 0;
        font-size: 12px;
        color: var(--journal-muted);
        .mixin-ellipsis-1();
      }
    }

    .right {
      display: flex;
      flex: none;
      flex-flow: row nowrap;
      gap: 6px;
      align-items: center;
    }
  }
</style>
