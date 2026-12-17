<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import TitleContent from '../components/TitleContent.svelte'
  import { t } from '@/plugins/i18n'
  import { openUrl } from '@/shared/ipc/app'

  const REPO_URL = 'https://github.com/ShaoLongFei/any-listen'
  const UPSTREAM_URL = 'https://github.com/any-listen/any-listen'
</script>

<TitleContent>
  <div class="settings-about">
    <header class="about-head">
      <div class="about-title-group">
        <span class="about-kicker">{$t('settings__about_edition')}</span>
        <h3>Any Listen</h3>
      </div>
      <span class="about-badge">B1 · {$t('journal.title')}</span>
    </header>

    <p class="about-desc">{$t('settings__about_p1')}</p>
    <p class="about-desc muted">{$t('settings__about_p2')}</p>

    <dl class="about-meta">
      <div class="meta-row">
        <dt>{$t('settings__about_p4')}</dt>
        <dd>
          <Btn
            link
            onclick={() => {
              void openUrl(REPO_URL)
            }}
          >
            {REPO_URL}
          </Btn>
        </dd>
      </div>
      <div class="meta-row">
        <dt>{$t('settings__about_upstream_label')}</dt>
        <dd>
          <Btn
            link
            onclick={() => {
              void openUrl(UPSTREAM_URL)
            }}
          >
            {UPSTREAM_URL}
          </Btn>
          <span class="upstream-note">{$t('settings__about_upstream_note')}</span>
        </dd>
      </div>
      <div class="meta-row">
        <dt>{$t('settings__about_license_label')}</dt>
        <dd class="license-text">{$t('settings__about_license_value')}</dd>
      </div>
    </dl>

    <div class="about-actions">
      <Btn
        min
        onclick={() => {
          void openUrl(REPO_URL)
        }}
      >
        {$t('settings__about_open_repo')}
      </Btn>
      <Btn
        min
        onclick={() => {
          void openUrl(UPSTREAM_URL)
        }}
      >
        {$t('settings__about_open_upstream')}
      </Btn>
    </div>
  </div>
</TitleContent>

<style lang="less">
  .settings-about {
    display: flex;
    flex-flow: column nowrap;
    gap: 12px;
    max-width: 64ch;
    padding: 18px 20px;
    font-size: 13.5px;
    line-height: 1.68;
    color: var(--journal-ink);
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .about-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--journal-line);
  }

  .about-title-group {
    display: flex;
    flex-flow: column nowrap;
    gap: 2px;

    h3 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: var(--journal-ink);
    }
  }

  .about-kicker {
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.05em;
    color: var(--journal-accent);
  }

  .about-badge {
    flex-shrink: 0;
    padding: 3px 9px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--journal-accent);
    background-color: var(--journal-wash);
    border: 1px solid var(--journal-line);
    border-radius: 999px;
  }

  .about-desc {
    margin: 0;

    &.muted {
      color: var(--journal-muted);
      font-size: 13px;
    }
  }

  .about-meta {
    margin: 2px 0 0;
    padding: 12px 14px;
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    background-color: var(--journal-surface-subtle);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
  }

  .meta-row {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr);
    gap: 8px 12px;
    align-items: baseline;

    dt {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--journal-muted);
    }

    dd {
      margin: 0;
      min-width: 0;
      display: flex;
      flex-flow: column nowrap;
      align-items: flex-start;
      gap: 3px;
      word-break: break-all;

      :global(button.link) {
        color: var(--journal-accent);
        text-decoration: underline;
        text-align: left;
      }
    }
  }

  .upstream-note {
    font-size: 12px;
    color: var(--journal-muted);
    line-height: 1.5;
  }

  .license-text {
    font-size: 12.5px;
    color: var(--journal-ink);
  }

  .about-actions {
    display: flex;
    flex-flow: row wrap;
    gap: 8px;
    padding-top: 4px;
  }

  @media (max-width: 560px) {
    .meta-row {
      grid-template-columns: minmax(0, 1fr);
      gap: 3px;
    }
  }
</style>
