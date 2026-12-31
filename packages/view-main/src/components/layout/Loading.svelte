<script lang="ts">
  import { t } from '@/plugins/i18n'
</script>

<div class="startup-loading" role="status" aria-live="polite">
  <div class="startup-card">
    <svg class="brand-wave" viewBox="0 0 120 120" width="52" height="52" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="koda-load-g" x1="14" y1="22" x2="106" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#FF7882" />
          <stop offset="50%" stop-color="#E13279" />
          <stop offset="100%" stop-color="#5B34E8" />
        </linearGradient>
      </defs>
      <path d="M14 66 C29 94, 46 94, 60 60 C74 26, 91 26, 106 54" stroke="#FF7882" stroke-width="12" stroke-linecap="round" opacity="0.32" />
      <path class="wave-race" d="M14 56 C29 20, 46 20, 60 60 C74 98, 91 98, 106 62" stroke="url(#koda-load-g)" stroke-width="14.5" stroke-linecap="round" />
    </svg>
    <div class="brand">Koda</div>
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

  .brand-wave {
    margin-bottom: 2px;
  }

  .wave-race {
    stroke-dasharray: 48 18;
    animation: koda-wave-race 1.5s linear infinite;
  }

  @keyframes koda-wave-race {
    0% {
      stroke-dashoffset: 0;
    }
    100% {
      stroke-dashoffset: -132;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .wave-race {
      stroke-dasharray: none;
      animation: none;
    }

    .pulse-bar span {
      animation: none;
      width: 50%;
      transform: translateX(50%);
    }
  }
</style>
