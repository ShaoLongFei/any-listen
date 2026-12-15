<script lang="ts">
  import { t } from '@/plugins/i18n'
</script>

<div class="startup-loading" role="status" aria-live="polite">
  <div class="startup-card">
    <div class="brand">Any Listen</div>
    <div class="kicker">{$t('journal.title')}</div>
    <div class="pulse-bar" aria-hidden="true"><span></span></div>
    <p class="label">{$t('loading')}</p>
  </div>
</div>

<style lang="less">
  .startup-loading {
    position: relative;
    display: flex;
    flex: auto;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    padding: 24px;
    background-color: var(--journal-paper);
    color: var(--journal-ink);
  }

  .startup-card {
    display: flex;
    flex-flow: column nowrap;
    align-items: center;
    gap: 8px;
    text-align: center;
  }

  .brand {
    font-family: var(--journal-serif);
    font-size: 28px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--journal-ink);
  }

  .kicker {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--journal-accent);
  }

  .pulse-bar {
    position: relative;
    width: 120px;
    height: 3px;
    margin: 10px 0 4px;
    overflow: hidden;
    background-color: var(--journal-line);
    border-radius: 999px;

    span {
      position: absolute;
      inset: 0 auto 0 0;
      width: 44%;
      background-color: var(--journal-accent);
      border-radius: 999px;
      animation: journal-slide 1.2s ease-in-out infinite;
    }
  }

  .label {
    margin: 0;
    font-size: 13px;
    color: var(--journal-muted);
  }

  @keyframes journal-slide {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(300%);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .pulse-bar span {
      animation: none;
      width: 50%;
      transform: translateX(50%);
    }
  }
</style>
