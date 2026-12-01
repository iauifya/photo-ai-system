import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ImageValidationError, type ImageMetadata } from '../server/processing/image'

const validationCodes = new Set(['empty_file', 'file_too_large', 'corrupt_or_undecodable', 'mime_mismatch',
  'extension_mismatch', 'pixel_limit', 'unsupported_image', 'derivative_too_large'])

export function decode(body: Buffer, filename: string, mime: string): Promise<{ preview: Buffer; metadata: ImageMetadata }> {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(new URL('./decode-child.ts', import.meta.url)), [], {
      execArgv: ['--import', 'tsx', '--max-old-space-size=256'], serialization: 'advanced', stdio: ['ignore','ignore','ignore','ipc']
    })
    const timer = setTimeout(() => { child.kill(); reject(new Error('decode_timeout')) }, 180_000)
    child.once('error', () => { clearTimeout(timer); reject(new Error('decode_failed')) })
    child.once('exit', () => { clearTimeout(timer); reject(new Error('decode_failed')) })
    child.once('message', (message: any) => {
      clearTimeout(timer)
      if (message.ok) resolve(message.result)
      else reject(validationCodes.has(message.code) ? new ImageValidationError(message.code) : new Error('decode_failed'))
      child.kill()
    })
    child.send({ body, filename, mime })
  })
}
