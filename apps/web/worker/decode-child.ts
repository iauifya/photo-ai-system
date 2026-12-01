import { processImage, ImageValidationError } from '../server/processing/image'

function sendResult(message: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!process.send) return reject(new Error('ipc_unavailable'))
    process.send(message, (error) => error ? reject(error) : resolve())
  })
}

process.once('message', async (input: { body: Buffer; filename: string; mime: string }) => {
  let message: unknown
  try { message = { ok: true, result: await processImage(input.body, input.filename, input.mime) } }
  catch (error) { message = { ok: false, code: error instanceof ImageValidationError ? error.message : 'decode_failed' } }
  try { await sendResult(message) }
  finally { process.disconnect() }
})
