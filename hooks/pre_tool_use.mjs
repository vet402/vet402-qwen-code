#!/usr/bin/env node
import { runPreToolUse } from "../policy.ts"

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString("utf8")
}

let output
try {
  output = await runPreToolUse(JSON.parse(await readStdin()))
} catch {
  output = {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "The vet402 check failed, so this call was stopped.",
    },
  }
}
console.log(JSON.stringify(output))
