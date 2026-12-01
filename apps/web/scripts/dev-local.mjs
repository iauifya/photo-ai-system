import { spawn } from 'node:child_process'

const children = [
  spawn(process.execPath, ['--env-file=.env', '--import', 'tsx', 'worker/index.ts'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/nuxt/bin/nuxt.mjs', 'dev', '--host', '127.0.0.1', ...process.argv.slice(2)], { stdio: 'inherit' })
]

let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
}

for (const child of children) {
  child.once('error', (error) => { console.error(error.message); stop(1) })
  child.once('exit', (code) => stop(code ?? 1))
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop(0))
