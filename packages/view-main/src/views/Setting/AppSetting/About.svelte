<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import TitleContent from '../components/TitleContent.svelte'
  import { t } from '@/plugins/i18n'
  import { openUrl } from '@/shared/ipc/app'

  const donate = async () => {
    void openUrl('https://donate.toside.cn/qrcode/')
  }
</script>

<TitleContent>
  <div class="settings-about">
    <p>{$t('settings__about_p1')}</p>
    <p>{$t('settings__about_p2')}</p>
    <p>{$t('settings__about_p3')}</p>
    <p>
      {$t('settings__about_p4')}
      <Btn
        link
        onclick={() => {
          void openUrl('https://github.com/any-listen/any-listen#readme')
        }}
      >
        https://github.com/any-listen/any-listen
      </Btn>
    </p>
    <div class="about-actions">
      <Btn min onclick={donate}>{$t('donate')}</Btn>
    </div>
  </div>
</TitleContent>

<style lang="less">
  .settings-about {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    max-width: 60ch;
    padding: 16px 18px;
    font-size: 13.5px;
    line-height: 1.65;
    color: var(--journal-ink);
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  p {
    margin: 0;
    :global(button.link) {
      color: var(--journal-accent);
      text-decoration: underline;
    }
  }

  .about-actions {
    padding-top: 6px;
  }
</style>
