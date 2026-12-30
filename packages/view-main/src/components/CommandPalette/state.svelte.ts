export const commandPaletteState = $state({
  open: false,
  initialQuery: '',
})

export function openCommandPalette(initialQuery = ''): void {
  commandPaletteState.initialQuery = initialQuery
  commandPaletteState.open = true
}

export function closeCommandPalette(): void {
  commandPaletteState.open = false
  commandPaletteState.initialQuery = ''
}

export function toggleCommandPalette(): void {
  if (commandPaletteState.open) {
    closeCommandPalette()
  } else {
    openCommandPalette()
  }
}
