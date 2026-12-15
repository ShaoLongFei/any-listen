<script lang="ts">
  import { extI18n, extT } from '@/modules/extension/i18n'
  import { query, replace } from '@/plugins/routes'
  import ExtenstionList from './ExtenstionList.svelte'
  import SettingView from './SettingView.svelte'
  import Empty from '@/components/material/Empty.svelte'
  import { onMount } from 'svelte'
  import { getAllExtensionSettings } from '@/modules/extension/store/actions'
  import { extensionEvent } from '@/modules/extension/store/event'
  import type { ExtenstionListItem } from './shared'

  let extSettings = $state<AnyListen.Extension.ExtensionSetting[]>([])
  let loaded = $state(false)

  const settings = $derived.by(() => {
    return extSettings.map((extension) => {
      return {
        id: extension.id,
        name: $extT(extension.id, extension.name),
        settings: extension.settingItems.map((s) => {
          const ss = {
            ...s,
            name: extI18n.t(extension.id, s.name),
            description: extI18n.t(extension.id, s.description),
          }
          switch (ss.type) {
            case 'selection':
              ss.enumName = ss.enumName.map((n) => extI18n.t(extension.id, n))
              break
            case 'configCheckbox':
              ss.actionCommands &&= ss.actionCommands.map((n) => `${extension.id}:${n}`)
              ss.actionCommandNames &&= ss.actionCommandNames.map((n) => extI18n.t(extension.id, n))
              break
            case 'configCheckboxMultiple':
              ss.value ??= []
              ss.actionCommands &&= ss.actionCommands.map((n) => `${extension.id}:${n}`)
              ss.actionCommandNames &&= ss.actionCommandNames.map((n) => extI18n.t(extension.id, n))
              break
            default:
              break
          }
          return ss
        }),
      }
    })
  })
  const hasExplicitExt = $derived(Boolean($query.id && settings.some((e) => e.id == $query.id)))
  const activeExt = $derived(settings.find((e) => e.id == $query.id) ?? settings[0])

  onMount(() => {
    void getAllExtensionSettings()
      .then((res) => {
        extSettings = res
      })
      .finally(() => {
        loaded = true
      })

    const unsub = extensionEvent.on('extenstionSettingUpdated', (setting) => {
      const targetExt = extSettings.find((e) => e.id == setting.id)
      if (!targetExt) return
      for (const [field, value] of Object.entries(setting.setting)) {
        const targetSetting = targetExt.settingItems.find((ss) => ss.field == field)
        if (targetSetting) {
          targetSetting.value = value as string | boolean
        }

        const targteConfigCheckboxSetting = targetExt.settingItems.find(
          (ss) => (ss.type === 'configCheckbox' || ss.type === 'configCheckboxMultiple') && ss.enumConfigFiled == field
        ) as
          | AnyListen.Extension.FormConfigValue<
              AnyListen.Extension.FormConfigCheckbox | AnyListen.Extension.FormConfigCheckboxMultiple
            >
          | undefined
        if (targteConfigCheckboxSetting) {
          targteConfigCheckboxSetting.enum = Array.isArray(value)
            ? value.map((v) => {
                return {
                  name: v[targteConfigCheckboxSetting.enumNameFiled],
                  value: v[targteConfigCheckboxSetting.enumFiled],
                  description: targteConfigCheckboxSetting.enumDescriptionFiled
                    ? v[targteConfigCheckboxSetting.enumDescriptionFiled]
                    : undefined,
                  raw: v,
                }
              })
            : []
        }
      }
    })

    return () => {
      unsub()
    }
  })
</script>

<div class="settings-extension-container" class:has-detail={hasExplicitExt}>
  {#if settings.length}
    <ExtenstionList
      list={settings}
      active={activeExt?.id}
      onchange={(ext: ExtenstionListItem) => {
        void replace('/settings', { type: 'extension', id: ext.id })
      }}
    />
    {#if activeExt}
      <SettingView
        id={activeExt.id}
        name={activeExt.name}
        list={activeExt.settings}
        onback={() => {
          void replace('/settings', { type: 'extension' })
        }}
      />
    {/if}
  {:else if loaded}
    <div class="empty-wrap">
      <Empty />
    </div>
  {/if}
</div>

<style lang="less">
  .settings-extension-container {
    display: flex;
    flex: 1 1 auto;
    flex-flow: row nowrap;
    min-height: 0;
    overflow: hidden;
  }

  .empty-wrap {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  @media (max-width: 700px) {
    .settings-extension-container {
      :global(.settings-list-container) {
        display: none;
      }
      :global(.settings-extension-list) {
        width: 100%;
        max-width: none;
        border-right: none;
      }

      &.has-detail {
        :global(.settings-extension-list) {
          display: none;
        }
        :global(.settings-list-container) {
          display: flex;
        }
      }
    }
  }
</style>
