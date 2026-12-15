<script lang="ts">
  import { updateSetting } from '@/modules/setting/store/action'
  import { t } from '@/plugins/i18n'
  import TitleContent from '../components/TitleContent.svelte'
  import Input from '@/components/base/Input.svelte'
  import Switch from '@/components/base/Switch.svelte'
  import { settingState } from '@/modules/setting/store/state'
  import { debounce } from '@/shared'
  import { onMount } from 'svelte'
  import { settingEvent } from '@/modules/setting/store/event'

  let enable = $state(settingState.setting['network.proxy.enable'])
  let host = $state(settingState.setting['network.proxy.host'])
  let port = $state(settingState.setting['network.proxy.port'])
  const handleSaveEnabled = debounce((next: boolean) => {
    void updateSetting({
      'network.proxy.enable': next,
    })
  })

  onMount(() => {
    return settingEvent.on('updated', (keys, settings) => {
      if (keys.includes('network.proxy.enable')) {
        enable = settings['network.proxy.enable']!
      }
      if (keys.includes('network.proxy.host')) {
        host = settings['network.proxy.host']!
      }
      if (keys.includes('network.proxy.port')) {
        port = settings['network.proxy.port']!
      }
    })
  })
</script>

<TitleContent name={$t('settings.network.proxy')} desc={$t('settings.network.proxy_desc')}>
  <div class="network-form">
    <Switch
      id="settings.network.proxy_enable"
      label={$t('settings.network.proxy_enable')}
      checked={enable}
      disabled={!import.meta.env.VITE_IS_DESKTOP}
      onchange={(val) => {
        enable = val
        handleSaveEnabled(val)
      }}
    />
    <div class="proxy-inputs">
      <Input
        id="settings.network.proxy_host"
        placeholder={$t('settings.network.proxy_host_placeholder')}
        value={host}
        disabled={!import.meta.env.VITE_IS_DESKTOP}
        onchange={(val) => {
          host = val
        }}
        onblur={() => {
          void updateSetting({
            'network.proxy.host': host.trim(),
          })
        }}
      />
      <Input
        id="settings.network.proxy_port"
        placeholder={$t('settings.network.proxy_port_placeholder')}
        value={port}
        disabled={!import.meta.env.VITE_IS_DESKTOP}
        onchange={(val) => {
          port = val
        }}
        onblur={() => {
          void updateSetting({
            'network.proxy.port': port.trim(),
          })
        }}
      />
    </div>
    {#if import.meta.env.VITE_IS_WEB}
      <p class="small">{$t('settings.extension.gh_mirror_hosts_web_tip')}</p>
    {/if}
  </div>
</TitleContent>

<style lang="less">
  .network-form {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    max-width: 520px;
  }

  .proxy-inputs {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    gap: 10px;
  }

  @media (max-width: 520px) {
    .proxy-inputs {
      grid-template-columns: 1fr;
    }
  }
</style>
