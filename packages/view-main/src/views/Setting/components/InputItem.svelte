<script lang="ts">
  import Input from '@/components/base/Input.svelte'
  import Textarea from '@/components/base/Textarea.svelte'
  import TitleContent from './TitleContent.svelte'

  let {
    id,
    name,
    desc,
    value,
    textarea,
    onchange,
  }: {
    id: string
    name: string
    desc?: string
    value: string
    textarea?: boolean
    onchange: (value: string) => void
  } = $props()
</script>

<TitleContent {name} {desc}>
  <div class="settings-item-input">
    {#if textarea}
      <Textarea {id} {value} {onchange} />
    {:else}
      <Input {id} {value} {onchange} />
    {/if}
  </div>
</TitleContent>

<style lang="less">
  .settings-item-input {
    :global(input) {
      width: 100%;
      max-width: 520px;
    }
    :global(textarea) {
      width: 100%;
      max-width: 520px;
      min-height: 76px;
    }
  }
</style>
