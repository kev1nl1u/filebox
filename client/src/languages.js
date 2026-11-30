// Languages load on demand, so opening a .env never downloads the Rust parser.
export async function loadLanguage(key) {
  switch (key) {
    case 'javascript': return (await import('@codemirror/lang-javascript')).javascript({ jsx: true })
    case 'typescript': return (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true })
    case 'json': return (await import('@codemirror/lang-json')).json()
    case 'python': return (await import('@codemirror/lang-python')).python()
    case 'html': return (await import('@codemirror/lang-html')).html()
    case 'css': return (await import('@codemirror/lang-css')).css()
    case 'markdown': return (await import('@codemirror/lang-markdown')).markdown()
    case 'yaml': return (await import('@codemirror/lang-yaml')).yaml()
    case 'sql': return (await import('@codemirror/lang-sql')).sql()
    case 'xml': return (await import('@codemirror/lang-xml')).xml()
    case 'php': return (await import('@codemirror/lang-php')).php()
    case 'rust': return (await import('@codemirror/lang-rust')).rust()
    case 'cpp': return (await import('@codemirror/lang-cpp')).cpp()
    case 'java': return (await import('@codemirror/lang-java')).java()
    case 'go': return (await import('@codemirror/lang-go')).go()
    case 'shell': return legacy(import('@codemirror/legacy-modes/mode/shell'), 'shell')
    case 'toml': return legacy(import('@codemirror/legacy-modes/mode/toml'), 'toml')
    case 'properties': return legacy(import('@codemirror/legacy-modes/mode/properties'), 'properties')
    case 'dockerfile': return legacy(import('@codemirror/legacy-modes/mode/dockerfile'), 'dockerFile')
    case 'nginx': return legacy(import('@codemirror/legacy-modes/mode/nginx'), 'nginx')
    case 'diff': return legacy(import('@codemirror/legacy-modes/mode/diff'), 'diff')
    default: return null
  }
}

async function legacy(modPromise, name) {
  const [{ StreamLanguage }, mod] = await Promise.all([import('@codemirror/language'), modPromise])
  return StreamLanguage.define(mod[name])
}
