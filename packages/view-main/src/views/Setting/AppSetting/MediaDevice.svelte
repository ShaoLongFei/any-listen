<script lang="ts">
  import { i18n, t } from '@/plugins/i18n'
  import TitleContent from '../components/TitleContent.svelte'
  import { onMount } from 'svelte'
  import Selection from '@/components/base/Selection.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import {
    getHasMediaDevicePermission,
    getMediaDeviceIdSetting,
    getMediaDevices,
    requestMediaDevicePermission,
    saveMediaDeviceIdSetting,
  } from '@/modules/player/store/mediaDevice'
  import { showNotify } from '@/components/apis/notify'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { playerEvent } from '@/modules/player/store/event'

  let hasDevicePermission = $state(true)
  let deviceList = $state.raw<Array<{ deviceId: string; label: string }>>([])
  let mediaDeviceId = $state(getMediaDeviceIdSetting())

  onMount(() => {
    const getList = () => {
      void getMediaDevices()
        .then((devices) => {
          deviceList = devices
        })
        .finally(() => {
          hasDevicePermission = getHasMediaDevicePermission()
        })
    }
    getList()

    navigator.mediaDevices?.addEventListener('devicechange', getList)
    const unsub = playerEvent.on('mediaDeviceChanged', () => {
      const newId = getMediaDeviceIdSetting()
      if (mediaDeviceId == newId) return
      mediaDeviceId = newId
    })
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', getList)
      unsub()
    }
  })
</script>

<TitleContent name={$t('settings.player.media_device')}>
  <div class="media-device">
    <Selection
      itemkey="deviceId"
      itemname="label"
      value={mediaDeviceId}
      list={deviceList}
      onchange={(val) => {
        void saveMediaDeviceIdSetting(val)
      }}
    />
    {#if import.meta.env.VITE_IS_WEB && !hasDevicePermission}
      <div class="permission-tip">
        <p><SvgIcon name="warning" /><span>{$t('settings.player.media_device_permission_tip')}</span></p>
        <div>
          <Btn
            min
            onclick={async () => {
              try {
                await requestMediaDevicePermission()
                void getMediaDevices().then((devices) => {
                  deviceList = devices
                })
                hasDevicePermission = getHasMediaDevicePermission()
              } catch (err) {
                showNotify(i18n.t('settings.player.media_device_get_permission_failed', { msg: (err as Error).message }))
              }
            }}>{$t('settings.player.media_device_get_permission')}</Btn
          >
        </div>
      </div>
    {/if}
  </div>
</TitleContent>

<style lang="less">
  .media-device {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
  }

  .permission-tip {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    max-width: 480px;
    padding: 12px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);

    p {
      display: flex;
      flex-flow: row nowrap;
      gap: 8px;
      align-items: flex-start;
      margin: 0;
      font-size: 12.5px;
      line-height: 1.5;
      color: var(--journal-danger);

      :global(.svg-icon) {
        flex: none;
        width: 16px;
        height: 16px;
        margin-top: 2px;
      }
    }
  }
</style>
