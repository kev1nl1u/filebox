// Runs before first paint: apply the remembered skin and mode so a Metro or
// dark user never sees a flash of the default Quaderno light.
try {
  const look = JSON.parse(localStorage.getItem('filebox-look') || '{}')
  const root = document.documentElement
  if (['quaderno', 'metro', 'standard'].includes(look.skin)) root.dataset.skin = look.skin
  const mode = look.mode === 'light' || look.mode === 'dark' ? look.mode
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  root.dataset.mode = mode
} catch { /* storage unavailable: defaults */ }
