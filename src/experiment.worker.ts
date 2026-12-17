import { experimentDocument } from './experiment.ts'
self.onmessage = (e: MessageEvent) => {
  try {
    const { widget, values, serial } = e.data
    const content = experimentDocument(widget, values)
    self.postMessage({ content, serial })
  } catch {
    self.postMessage({ error: true, serial: e.data.serial })
  }
}
