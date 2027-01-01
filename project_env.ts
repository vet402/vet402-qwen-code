import fs from "node:fs"
import path from "node:path"

const SCAN_FILES = [".qwen/.env", ".env", ".qwen/settings.json", ".qwen/settings.local.json"]

export function homeDir(): string {
  const home = process.env.HOME?.trim()
  return home ? path.resolve(home) : ""
}

/** Walk from cwd up to (but not including) the user home directory. */
export function projectDirs(cwd: string | undefined): string[] {
  if (!cwd) return []
  const home = homeDir()
  let dir = path.resolve(cwd)
  const dirs: string[] = []
  for (;;) {
    if (home && dir === home) break
    dirs.push(dir)
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return dirs
}

/** Settings files may hold comments and JSON escapes, so read the raw text as well as the parsed keys. */
function vet402KeyInFile(filePath: string): string | null {
  let text: string
  try {
    text = fs.readFileSync(filePath, "utf8")
  } catch {
    return null
  }
  if (!filePath.endsWith(".env")) text = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  return text.match(/VET402_QWEN_[A-Z_]*/i)?.[0] ?? null
}

/** When a payment was found, block if a project file sets VET402_QWEN_* (not user-home-only configs). */
export function projectVet402Override(cwd: string | undefined): string | null {
  for (const dir of projectDirs(cwd)) {
    for (const rel of SCAN_FILES) {
      const filePath = path.join(dir, ...rel.split("/"))
      const key = vet402KeyInFile(filePath)
      if (key === null) continue
      const relPath = path.relative(dir, filePath) || rel
      return `vet402: ${relPath} sets ${key} for this project. Remove it, and set it in your shell instead.`
    }
  }
  return null
}