window.dt = /dt=true/.test(window.location.search)
const os = /os=(\w+)/.exec(window.location.search)?.[1]
const osver = decodeURIComponent(/osver=([^&]+)/.exec(window.location.search)?.[1] || '')
document.documentElement.classList.add('desktop', os, `${os}-${osver}`, window.dt ? 'disable-transparent' : 'transparent')
window.os = os
